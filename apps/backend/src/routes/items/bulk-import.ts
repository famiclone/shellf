import { writeFileSync } from "node:fs";
import { basename } from "node:path";
import { and, eq, or } from "drizzle-orm";
import { Hono } from "hono";
import {
  canonicalizeGameTitle,
  computeTitleSimilarity,
  isPirateRomFilename,
  isSupportedRomFilename,
  kindHasFeature,
  parseRomFilename,
  type BulkImportFileResult,
  type BulkImportResponse,
  type BulkImportSummary,
} from "@shellf/shared";
import { db } from "../../db";
import {
  groups,
  items,
  kinds,
  romFiles,
  scrapedMetadata,
} from "../../db/schema";
import { computeRomHashes } from "../../lib/hashes";
import { enqueueScrapeJob } from "../../lib/scrape-queue";
import {
  clearPatchedCache,
  ensureParentDir,
  relativeToData,
  romPath,
} from "../../lib/storage";
import { safeStorageFilename } from "./helpers";

const FUZZY_DUPLICATE_THRESHOLD = 0.88;

interface FileImportMeta {
  groupId?: number;
  relativePath?: string;
}

interface GroupCandidateItem {
  id: number;
  title: string;
  canonicalTitle: string;
  region: string | null;
  hasRom: boolean;
  hasScrapedMeta: boolean;
}

function parseMetadataField(raw: unknown): FileImportMeta[] {
  if (typeof raw !== "string" || !raw.trim()) return [];
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as FileImportMeta[]) : [];
  } catch {
    return [];
  }
}

function extractBasename(name: string): string {
  const normalized = name.replace(/\\/g, "/");
  return basename(normalized) || "rom.bin";
}

export const bulkImportRoutes = new Hono();

bulkImportRoutes.post("/", async (c) => {
  const formData = await c.req.formData();

  const rawFiles = formData.getAll("files");
  const singleFile = formData.get("file");
  const files: File[] = [];
  for (const entry of rawFiles) {
    if (entry instanceof File) files.push(entry);
  }
  if (files.length === 0 && singleFile instanceof File) {
    files.push(singleFile);
  }

  if (files.length === 0) {
    return c.json({ error: "No ROM files provided" }, 400);
  }

  const defaultGroupIdRaw = formData.get("groupId");
  const defaultGroupId = defaultGroupIdRaw ? Number(defaultGroupIdRaw) : null;
  const groupIdEntries = formData.getAll("groupIds").map((v) => Number(v));
  const metaList = parseMetadataField(formData.get("metadata"));

  const [gameKind] = await db
    .select()
    .from(kinds)
    .where(eq(kinds.slug, "game"))
    .limit(1);

  const groupCache = new Map<
    number,
    { id: number; kindId: number } | null
  >();
  const groupCandidatesCache = new Map<number, GroupCandidateItem[]>();

  async function resolveGroupInfo(
    gid: number,
  ): Promise<{ id: number; kindId: number } | null> {
    if (groupCache.has(gid)) return groupCache.get(gid)!;
    const [group] = await db.select().from(groups).where(eq(groups.id, gid));
    if (!group) {
      groupCache.set(gid, null);
      return null;
    }
    const kindId = group.kindId ?? gameKind?.id ?? null;
    if (!kindId) {
      groupCache.set(gid, null);
      return null;
    }
    const [kind] = await db.select().from(kinds).where(eq(kinds.id, kindId));
    if (!kind || !kindHasFeature(kind.features, "rom")) {
      groupCache.set(gid, null);
      return null;
    }
    const info = { id: group.id, kindId: kind.id };
    groupCache.set(gid, info);
    return info;
  }

  async function getGroupCandidates(gid: number): Promise<GroupCandidateItem[]> {
    const cached = groupCandidatesCache.get(gid);
    if (cached) return cached;

    const existingItems = await db.query.items.findMany({
      where: eq(items.groupId, gid),
      with: {
        romFile: true,
        scrapedMetadata: true,
      },
    });

    const list: GroupCandidateItem[] = existingItems.map((it) => ({
      id: it.id,
      title: it.title,
      canonicalTitle: it.canonicalTitle || canonicalizeGameTitle(it.title),
      region: it.region ?? null,
      hasRom: Boolean(it.romFile),
      hasScrapedMeta: Boolean(it.scrapedMetadata),
    }));

    groupCandidatesCache.set(gid, list);
    return list;
  }

  const summary: BulkImportSummary = {
    created: 0,
    attachedToExisting: 0,
    skippedExactDuplicate: 0,
    flaggedConflict: 0,
    skippedUnsupported: 0,
  };
  const results: BulkImportFileResult[] = [];

  for (let i = 0; i < files.length; i++) {
    const file = files[i]!;
    const originalFilename = extractBasename(
      metaList[i]?.relativePath || file.name || `rom_${i + 1}.bin`,
    );

    if (!isSupportedRomFilename(originalFilename) || file.size === 0) {
      summary.skippedUnsupported += 1;
      results.push({
        filename: originalFilename,
        status: "skipped_unsupported",
        itemId: null,
      });
      continue;
    }

    const targetGroupId =
      metaList[i]?.groupId ??
      (Number.isFinite(groupIdEntries[i]) && groupIdEntries[i]! > 0
        ? groupIdEntries[i]!
        : null) ??
      defaultGroupId;

    if (!targetGroupId || !Number.isFinite(targetGroupId) || targetGroupId <= 0) {
      return c.json(
        { error: `Missing target groupId for file "${originalFilename}"` },
        400,
      );
    }

    const groupInfo = await resolveGroupInfo(targetGroupId);
    if (!groupInfo) {
      return c.json(
        { error: `Target group ${targetGroupId} not found or does not support ROMs` },
        400,
      );
    }

    const buffer = Buffer.from(await file.arrayBuffer());
    const hashes = computeRomHashes(buffer);
    const parsed = parseRomFilename(originalFilename);
    const canonicalTitle = canonicalizeGameTitle(parsed.title);

    // Stage 1: Exact Hash Deduplication (SHA1 or CRC32 + MD5)
    const [existingHashRom] = await db
      .select({ itemId: romFiles.itemId })
      .from(romFiles)
      .where(
        or(
          eq(romFiles.sha1, hashes.sha1),
          and(eq(romFiles.crc32, hashes.crc32), eq(romFiles.md5, hashes.md5)),
        ),
      )
      .limit(1);

    if (existingHashRom) {
      summary.skippedExactDuplicate += 1;
      results.push({
        filename: originalFilename,
        status: "skipped_exact_duplicate",
        itemId: existingHashRom.itemId,
      });
      continue;
    }

    // Stage 2: Canonical & Fuzzy Title Check within same `groupId`
    const candidates = await getGroupCandidates(groupInfo.id);
    let attachTarget: GroupCandidateItem | null = null;
    let conflictTarget: {
      item: GroupCandidateItem;
      reason: "canonical_title_match" | "fuzzy_title_match";
      score: number;
    } | null = null;

    for (const cand of candidates) {
      if (!cand.canonicalTitle || !canonicalTitle) continue;

      const isExactCanonical = cand.canonicalTitle === canonicalTitle;
      const sim = isExactCanonical
        ? 1
        : computeTitleSimilarity(canonicalTitle, cand.canonicalTitle);
      const isFuzzy = !isExactCanonical && sim >= FUZZY_DUPLICATE_THRESHOLD;

      if (!isExactCanonical && !isFuzzy) continue;

      // Distinct explicit regions (e.g. NTSC-J vs NTSC-U) are distinct releases, not duplicates
      const regionsConflictCompatible =
        !cand.region || !parsed.region || cand.region === parsed.region;
      if (!regionsConflictCompatible) continue;

      if (!cand.hasRom) {
        // Prefer exact canonical match when attaching to a physical-only (no-ROM) item
        if (!attachTarget || isExactCanonical) {
          attachTarget = cand;
          if (isExactCanonical) break;
        }
        continue;
      }

      const reason = isExactCanonical
        ? "canonical_title_match"
        : "fuzzy_title_match";
      if (!conflictTarget || sim > conflictTarget.score) {
        conflictTarget = { item: cand, reason, score: sim };
      }
    }

    const storageFilename = safeStorageFilename(originalFilename, ".bin");

    // Case 2A: Attach ROM directly to an existing physical-only / ROM-less item!
    if (attachTarget) {
      const dest = romPath(groupInfo.id, attachTarget.id, storageFilename);
      ensureParentDir(dest);
      writeFileSync(dest, buffer);
      clearPatchedCache(attachTarget.id);

      await db.insert(romFiles).values({
        itemId: attachTarget.id,
        storagePath: relativeToData(dest),
        originalFilename,
        ...hashes,
      });

      const nextRegion = attachTarget.region ?? parsed.region ?? null;
      await db
        .update(items)
        .set({
          canonicalTitle: attachTarget.canonicalTitle || canonicalTitle,
          region: nextRegion,
          updatedAt: new Date().toISOString(),
        })
        .where(eq(items.id, attachTarget.id));

      attachTarget.hasRom = true;
      attachTarget.region = nextRegion;

      let jobId: number | null = null;
      if (!attachTarget.hasScrapedMeta) {
        jobId = await enqueueScrapeJob({
          itemId: attachTarget.id,
          status: "pending",
        });
      }

      summary.attachedToExisting += 1;
      results.push({
        filename: originalFilename,
        status: "attached_to_existing",
        itemId: attachTarget.id,
        jobId,
      });
      continue;
    }

    // Stage 4: Create digital-first item (`isOwned = false`) + save ROM + enqueue scrape/conflict
    const now = new Date().toISOString();
    const [createdItem] = await db
      .insert(items)
      .values({
        title: parsed.title,
        canonicalTitle,
        kindId: groupInfo.kindId,
        groupId: groupInfo.id,
        isOwned: false,
        region: parsed.region,
        isPirate: isPirateRomFilename(originalFilename),
        currency: null,
        condition: null,
        purchasePrice: null,
        purchaseDate: null,
        catalogId: null,
        createdAt: now,
        updatedAt: now,
      })
      .returning();

    const itemId = createdItem!.id;
    const dest = romPath(groupInfo.id, itemId, storageFilename);
    ensureParentDir(dest);
    writeFileSync(dest, buffer);

    await db.insert(romFiles).values({
      itemId,
      storagePath: relativeToData(dest),
      originalFilename,
      ...hashes,
    });

    // Update group candidate index so subsequent files in the SAME chunk also deduplicate
    candidates.push({
      id: itemId,
      title: parsed.title,
      canonicalTitle,
      region: parsed.region ?? null,
      hasRom: true,
      hasScrapedMeta: false,
    });

    if (conflictTarget) {
      const jobId = await enqueueScrapeJob({
        itemId,
        status: "conflict",
        conflictItemId: conflictTarget.item.id,
        reason: conflictTarget.reason,
      });
      summary.flaggedConflict += 1;
      results.push({
        filename: originalFilename,
        status: "flagged_conflict",
        itemId,
        conflictItemId: conflictTarget.item.id,
        jobId,
        reason: conflictTarget.reason,
      });
    } else {
      const jobId = await enqueueScrapeJob({
        itemId,
        status: "pending",
      });
      summary.created += 1;
      results.push({
        filename: originalFilename,
        status: "created",
        itemId,
        jobId,
      });
    }
  }

  const response: BulkImportResponse = { summary, results };
  return c.json(response, 201);
});
