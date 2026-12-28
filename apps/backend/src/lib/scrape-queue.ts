import { writeFileSync } from "node:fs";
import { and, asc, desc, eq, inArray, ne } from "drizzle-orm";
import {
  canonicalizeGameTitle,
  type ImportQueueItemSummary,
  type ImportQueueJobView,
  type ImportQueueStatusCounts,
  type ImportQueueStatusResponse,
  type Region,
  type ResolveImportJobInput,
  type ScrapeJobStatus,
} from "@shellf/shared";
import { db } from "../db";
import {
  groups,
  items,
  mediaAssets,
  romFiles,
  scrapedMetadata,
  scrapeQueue,
} from "../db/schema";
import {
  isScreenScraperConfigured,
  lookupByHash,
  lookupBySerial,
  lookupByTitle,
  ScreenScraperError,
  type ScreenScraperResult,
} from "./screenscraper";
import {
  enrichMetadataWithFallbacks,
  type MergedMetadataResult,
} from "./metadata-enricher";
import { localizeScrapedMedia } from "./scraped-media-cache";
import {
  clearPatchedCache,
  deleteItemFiles,
  deleteStoredFile,
  ensureParentDir,
  mediaPath,
  relativeToData,
} from "./storage";
import { attachTagNames } from "./tags";
import { getItemOr404, type ItemWithRelations } from "../routes/items/helpers";

export interface ScrapeQueueOptions {
  /** Automatically run background loop when jobs are enqueued. Default true. */
  autoRun?: boolean;
  /** Base delay in ms for exponential backoff retries on 429/network errors. */
  retryBaseDelayMs?: number;
  /** Optional override for ScreenScraper lookup (useful in tests). */
  scrapeImpl?: (
    item: ItemWithRelations,
    searchQuery?: string | null,
  ) => Promise<ScreenScraperResult | null>;
  /** Optional override for cover download (useful in tests). */
  downloadCoverImpl?: (
    itemId: number,
    coverUrl: string,
  ) => Promise<void>;
}

const MAX_ATTEMPTS = 3;

let queueOptions: Required<
  Pick<ScrapeQueueOptions, "autoRun" | "retryBaseDelayMs">
> &
  Pick<ScrapeQueueOptions, "scrapeImpl" | "downloadCoverImpl"> = {
  autoRun: process.env.NODE_ENV !== "test",
  retryBaseDelayMs: process.env.NODE_ENV === "test" ? 10 : 1500,
};

let workerRunning = false;
let workerPendingKick = false;

export function configureScrapeQueue(opts: ScrapeQueueOptions) {
  queueOptions = {
    ...queueOptions,
    ...opts,
  };
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function defaultScrapeItem(
  item: ItemWithRelations,
  searchQuery?: string | null,
): Promise<ScreenScraperResult | null> {
  const configured = await isScreenScraperConfigured();
  if (!configured) {
    throw new ScreenScraperError(
      "ScreenScraper credentials are not configured",
      { retryable: false },
    );
  }

  const systemShortName = item.group?.slug ?? "";
  const trimmedOverride = searchQuery?.trim() || "";
  if (trimmedOverride) {
    return lookupByTitle({
      title: trimmedOverride,
      systemShortName,
      region: item.region,
    });
  }

  if (item.romFile) {
    const byRom = await lookupByHash({
      crc: item.romFile.crc32,
      md5: item.romFile.md5,
      sha1: item.romFile.sha1,
      systemShortName,
      romFilename: item.romFile.originalFilename,
      romSize: item.romFile.size,
      title: item.title,
      region: item.region,
    });
    if (byRom) return byRom;
  }

  if (item.catalogId) {
    const bySerial = await lookupBySerial({
      serial: item.catalogId,
      systemShortName,
      region: item.region,
    });
    if (bySerial) return bySerial;
  }

  if (item.title.trim()) {
    return lookupByTitle({
      title: item.title,
      systemShortName,
      region: item.region,
    });
  }

  return null;
}

function inferImageExt(mimeType: string, url: string): string {
  const lower = mimeType.toLowerCase();
  if (lower.includes("png")) return ".png";
  if (lower.includes("webp")) return ".webp";
  if (lower.includes("gif")) return ".gif";
  if (lower.includes("jpeg") || lower.includes("jpg")) return ".jpg";
  try {
    const pathname = new URL(url).pathname.toLowerCase();
    if (pathname.endsWith(".jpg") || pathname.endsWith(".jpeg")) return ".jpg";
    if (pathname.endsWith(".webp")) return ".webp";
  } catch {
    // ignore invalid URL
  }
  return ".png";
}

async function defaultDownloadAndCacheCover(
  itemId: number,
  coverUrl: string,
): Promise<void> {
  if (!coverUrl) return;
  try {
    const response = await fetch(coverUrl);
    if (!response.ok) return;
    const mimeType = response.headers.get("content-type") || "image/png";
    if (!mimeType.startsWith("image/") && !mimeType.includes("octet-stream")) {
      return;
    }
    const buffer = Buffer.from(await response.arrayBuffer());
    if (buffer.length === 0) return;

    const ext = inferImageExt(mimeType, coverUrl);
    const filename = `scraped_box${ext}`;
    const dest = mediaPath(itemId, filename);
    ensureParentDir(dest);
    writeFileSync(dest, buffer);

    const existingScrapedBoxes = await db
      .select()
      .from(mediaAssets)
      .where(
        and(
          eq(mediaAssets.itemId, itemId),
          eq(mediaAssets.type, "box"),
          eq(mediaAssets.source, "scraped"),
        ),
      );

    const nextRel = relativeToData(dest);
    for (const prev of existingScrapedBoxes) {
      if (prev.storagePath !== nextRel) {
        deleteStoredFile(prev.storagePath);
      }
      await db.delete(mediaAssets).where(eq(mediaAssets.id, prev.id));
    }

    await db.insert(mediaAssets).values({
      itemId,
      type: "box",
      source: "scraped",
      storagePath: nextRel,
      mimeType: mimeType.startsWith("image/") ? mimeType.split(";")[0]! : "image/png",
      originalFilename: filename,
    });
  } catch {
    // Non-fatal: `scrapedMetadata.coverUrl` remains available as fallback
  }
}

async function findPostScrapeDuplicate(
  itemId: number,
  groupId: number,
  externalId: string,
  effectiveRegion: string | null,
): Promise<number | null> {
  if (!externalId) return null;
  const matches = await db
    .select({
      otherItemId: items.id,
      otherRegion: items.region,
    })
    .from(scrapedMetadata)
    .innerJoin(items, eq(items.id, scrapedMetadata.itemId))
    .where(
      and(
        eq(scrapedMetadata.externalId, externalId),
        eq(items.groupId, groupId),
        ne(items.id, itemId),
      ),
    );

  for (const row of matches) {
    const rA = effectiveRegion ?? null;
    const rB = row.otherRegion ?? null;
    if (rA === rB) {
      return row.otherItemId;
    }
  }
  return null;
}

async function applyScrapedResultToItem(
  item: ItemWithRelations,
  result: ScreenScraperResult | MergedMetadataResult,
): Promise<void> {
  const now = new Date().toISOString();
  const existingMeta = await db.query.scrapedMetadata.findFirst({
    where: eq(scrapedMetadata.itemId, item.id),
  });
  const wantsCartArt =
    item.condition === "cart_only" || item.condition === "loose";
  const mergedMedia = {
    box2dUrl: result.media?.box2dUrl ?? existingMeta?.media?.box2dUrl ?? null,
    support2dUrl:
      result.media?.support2dUrl ?? existingMeta?.media?.support2dUrl ?? null,
    marqueeUrl: result.media?.marqueeUrl ?? existingMeta?.media?.marqueeUrl ?? null,
    screenshotUrl:
      result.media?.screenshotUrl ?? existingMeta?.media?.screenshotUrl ?? null,
    titleScreenUrl:
      result.media?.titleScreenUrl ?? existingMeta?.media?.titleScreenUrl ?? null,
  };
  const nextCoverUrl = wantsCartArt
    ? (mergedMedia.support2dUrl ?? existingMeta?.coverUrl ?? result.coverUrl ?? null)
    : (result.coverUrl ?? mergedMedia.box2dUrl ?? existingMeta?.coverUrl ?? mergedMedia.support2dUrl ?? null);
  const localized = await localizeScrapedMedia(item.id, {
    coverUrl: nextCoverUrl,
    media: mergedMedia,
  });
  const source: "screenscraper" | "igdb" | "famiwiki" =
    "source" in result ? result.source : "screenscraper";
  const metadataValues = {
    source,
    externalId: result.externalId ?? existingMeta?.externalId ?? null,
    title: result.title ?? existingMeta?.title ?? null,
    description: result.description ?? existingMeta?.description ?? null,
    coverUrl: localized.coverUrl ?? existingMeta?.coverUrl ?? null,
    developer: result.developer ?? existingMeta?.developer ?? null,
    publisher: result.publisher ?? existingMeta?.publisher ?? null,
    releaseDate: result.releaseDate ?? existingMeta?.releaseDate ?? null,
    players: result.players ?? existingMeta?.players ?? null,
    rating: result.rating ?? existingMeta?.rating ?? null,
    media: localized.media ?? mergedMedia,
    rawPayload: result.rawPayload,
    syncedAt: now,
  };

  if (existingMeta) {
    await db
      .update(scrapedMetadata)
      .set(metadataValues)
      .where(eq(scrapedMetadata.itemId, item.id));
  } else {
    await db
      .insert(scrapedMetadata)
      .values({ itemId: item.id, ...metadataValues });
  }

  const nextTitle = result.title?.trim() || item.title;
  const nextRegion = item.region ?? result.detectedRegion ?? null;
  const nextAltTitle = item.altTitle ?? result.altTitle ?? null;

  await db
    .update(items)
    .set({
      title: nextTitle,
      altTitle: nextAltTitle,
      canonicalTitle: canonicalizeGameTitle(nextTitle),
      region: nextRegion,
      updatedAt: now,
    })
    .where(eq(items.id, item.id));

  if (result.genres.length > 0) {
    await attachTagNames(item.id, result.genres);
  }

  if (queueOptions.downloadCoverImpl && nextCoverUrl && !wantsCartArt) {
    await queueOptions.downloadCoverImpl(item.id, nextCoverUrl);
  }
}

export async function enqueueScrapeJob(params: {
  itemId: number;
  status?: ScrapeJobStatus;
  conflictItemId?: number | null;
  reason?: string | null;
  searchQuery?: string | null;
}): Promise<number> {
  const now = new Date().toISOString();
  const status = params.status ?? "pending";
  const [created] = await db
    .insert(scrapeQueue)
    .values({
      itemId: params.itemId,
      status,
      conflictItemId: params.conflictItemId ?? null,
      reason: params.reason ?? null,
      searchQuery: params.searchQuery ?? null,
      attempts: 0,
      error: null,
      createdAt: now,
      updatedAt: now,
    })
    .returning({ id: scrapeQueue.id });

  if (status === "pending" && queueOptions.autoRun) {
    kickScrapeQueueWorker();
  }

  return created!.id;
}

/**
 * Process all currently pending jobs sequentially until none remain.
 */
export async function drainScrapeQueue(): Promise<void> {
  if (workerRunning) {
    workerPendingKick = true;
    return;
  }

  workerRunning = true;
  try {
    do {
      workerPendingKick = false;
      while (true) {
        const [job] = await db
          .select()
          .from(scrapeQueue)
          .where(eq(scrapeQueue.status, "pending"))
          .orderBy(asc(scrapeQueue.id))
          .limit(1);

        if (!job) break;

        const now = new Date().toISOString();
        await db
          .update(scrapeQueue)
          .set({ status: "processing", updatedAt: now })
          .where(eq(scrapeQueue.id, job.id));

        const item = await getItemOr404(job.itemId);
        if (!item) {
          await db.delete(scrapeQueue).where(eq(scrapeQueue.id, job.id));
          continue;
        }

        try {
          let result: ScreenScraperResult | MergedMetadataResult | null = null;
          if (queueOptions.scrapeImpl) {
            result = await queueOptions.scrapeImpl(item, job.searchQuery);
          } else {
            let ssResult: ScreenScraperResult | null = null;
            try {
              ssResult = await defaultScrapeItem(item, job.searchQuery);
            } catch (ssErr) {
              console.warn(
                `[scrape-queue] ScreenScraper failed for item #${item.id}, trying fallbacks:`,
                ssErr instanceof Error ? ssErr.message : ssErr,
              );
            }
            result = await enrichMetadataWithFallbacks(item, ssResult);
          }

          if (!result) {
            await db
              .update(scrapeQueue)
              .set({
                status: "unmatched",
                reason: "scraper_not_found",
                attempts: job.attempts + 1,
                error: null,
                updatedAt: new Date().toISOString(),
              })
              .where(eq(scrapeQueue.id, job.id));
            continue;
          }

          const effectiveRegion = item.region ?? result.detectedRegion ?? null;
          const postScrapeDupId = await findPostScrapeDuplicate(
            item.id,
            item.groupId,
            result.externalId,
            effectiveRegion,
          );

          await applyScrapedResultToItem(item, result);

          if (postScrapeDupId) {
            await db
              .update(scrapeQueue)
              .set({
                status: "conflict",
                conflictItemId: postScrapeDupId,
                reason: "post_scrape_id_match",
                attempts: job.attempts + 1,
                error: null,
                updatedAt: new Date().toISOString(),
              })
              .where(eq(scrapeQueue.id, job.id));
          } else {
            await db
              .update(scrapeQueue)
              .set({
                status: "completed",
                conflictItemId: null,
                reason: null,
                attempts: job.attempts + 1,
                error: null,
                updatedAt: new Date().toISOString(),
              })
              .where(eq(scrapeQueue.id, job.id));
          }
        } catch (err) {
          const nextAttempts = job.attempts + 1;
          const message = err instanceof Error ? err.message : String(err);
          const isRetryable =
            err instanceof ScreenScraperError
              ? err.retryable
              : /429|timeout|network|fetch|econnreset/i.test(message);

          if (isRetryable && nextAttempts < MAX_ATTEMPTS) {
            const delayMs =
              queueOptions.retryBaseDelayMs * Math.pow(2, nextAttempts - 1);
            await db
              .update(scrapeQueue)
              .set({
                status: "pending",
                attempts: nextAttempts,
                error: message,
                updatedAt: new Date().toISOString(),
              })
              .where(eq(scrapeQueue.id, job.id));
            await sleep(delayMs);
          } else {
            await db
              .update(scrapeQueue)
              .set({
                status: "failed",
                attempts: nextAttempts,
                error: message,
                updatedAt: new Date().toISOString(),
              })
              .where(eq(scrapeQueue.id, job.id));
          }
        }
      }
    } while (workerPendingKick);
  } finally {
    workerRunning = false;
  }
}

export function kickScrapeQueueWorker(): void {
  void drainScrapeQueue().catch((err) => {
    console.error("[scrape-queue] background worker error:", err);
  });
}

export async function startScrapeQueueWorker(): Promise<void> {
  // Recover jobs interrupted mid-flight by a previous process shutdown
  await db
    .update(scrapeQueue)
    .set({ status: "pending", updatedAt: new Date().toISOString() })
    .where(eq(scrapeQueue.status, "processing"));

  if (queueOptions.autoRun) {
    kickScrapeQueueWorker();
  }
}

async function buildItemSummaries(
  itemIds: number[],
): Promise<Map<number, ImportQueueItemSummary>> {
  const unique = [...new Set(itemIds.filter((id) => id > 0))];
  const map = new Map<number, ImportQueueItemSummary>();
  if (!unique.length) return map;

  const rows = await db.query.items.findMany({
    where: inArray(items.id, unique),
    with: {
      group: true,
      romFile: true,
      mediaAssets: true,
      scrapedMetadata: true,
    },
  });

  for (const row of rows) {
    const scrapedBox = row.mediaAssets?.find(
      (m) => m.type === "box" && m.source === "scraped",
    );
    const anyBox = row.mediaAssets?.find((m) => m.type === "box");
    const coverAsset = scrapedBox ?? anyBox;
    const coverUrl = coverAsset
      ? `/api/items/${row.id}/media/${coverAsset.id}`
      : (row.scrapedMetadata?.coverUrl ?? null);

    map.set(row.id, {
      id: row.id,
      title: row.title,
      region: (row.region as Region | null) ?? null,
      isOwned: row.isOwned,
      groupId: row.groupId,
      groupName: row.group?.name ?? null,
      romFilename: row.romFile?.originalFilename ?? null,
      coverUrl,
    });
  }

  return map;
}

function shapeJobView(
  job: typeof scrapeQueue.$inferSelect,
  summaries: Map<number, ImportQueueItemSummary>,
): ImportQueueJobView {
  return {
    id: job.id,
    itemId: job.itemId,
    status: job.status,
    conflictItemId: job.conflictItemId ?? null,
    reason: job.reason ?? null,
    searchQuery: job.searchQuery ?? null,
    attempts: job.attempts,
    error: job.error ?? null,
    createdAt: job.createdAt,
    updatedAt: job.updatedAt,
    item: summaries.get(job.itemId) ?? null,
    conflictItem: job.conflictItemId
      ? (summaries.get(job.conflictItemId) ?? null)
      : null,
  };
}

export async function getImportQueueStatus(): Promise<ImportQueueStatusResponse> {
  const allJobs = await db
    .select()
    .from(scrapeQueue)
    .orderBy(desc(scrapeQueue.updatedAt), desc(scrapeQueue.id));

  const counts: ImportQueueStatusCounts = {
    pending: 0,
    processing: 0,
    completed: 0,
    unmatched: 0,
    conflict: 0,
    failed: 0,
    total: allJobs.length,
  };

  for (const j of allJobs) {
    if (j.status in counts) {
      counts[j.status] += 1;
    }
  }

  const activeRaw = allJobs
    .filter((j) => j.status === "processing" || j.status === "pending")
    .sort((a, b) => {
      if (a.status === b.status) return a.id - b.id;
      return a.status === "processing" ? -1 : 1;
    })
    .slice(0, 15);

  const problemRaw = allJobs
    .filter(
      (j) =>
        j.status === "conflict" ||
        j.status === "unmatched" ||
        j.status === "failed",
    )
    .slice(0, 100);

  const referencedItemIds: number[] = [];
  for (const j of [...activeRaw, ...problemRaw]) {
    referencedItemIds.push(j.itemId);
    if (j.conflictItemId) referencedItemIds.push(j.conflictItemId);
  }

  const summaries = await buildItemSummaries(referencedItemIds);

  return {
    counts,
    activeJobs: activeRaw.map((j) => shapeJobView(j, summaries)),
    problemJobs: problemRaw.map((j) => shapeJobView(j, summaries)),
  };
}

export async function resolveImportQueueJob(
  jobId: number,
  input: ResolveImportJobInput,
): Promise<{
  ok: true;
  action: ResolveImportJobInput["action"];
  mergedIntoItemId?: number;
}> {
  const [job] = await db
    .select()
    .from(scrapeQueue)
    .where(eq(scrapeQueue.id, jobId));
  if (!job) {
    throw new Error("JOB_NOT_FOUND");
  }

  const now = new Date().toISOString();

  if (input.action === "dismiss") {
    await db.delete(scrapeQueue).where(eq(scrapeQueue.id, jobId));
    return { ok: true, action: "dismiss" };
  }

  if (input.action === "keep_both") {
    const existingMeta = await db.query.scrapedMetadata.findFirst({
      where: eq(scrapedMetadata.itemId, job.itemId),
    });
    const nextStatus: ScrapeJobStatus = existingMeta ? "completed" : "pending";
    await db
      .update(scrapeQueue)
      .set({
        status: nextStatus,
        conflictItemId: null,
        reason: null,
        error: null,
        attempts: existingMeta ? job.attempts : 0,
        updatedAt: now,
      })
      .where(eq(scrapeQueue.id, jobId));

    if (nextStatus === "pending" && queueOptions.autoRun) {
      kickScrapeQueueWorker();
    }
    return { ok: true, action: "keep_both" };
  }

  if (input.action === "merge_into_existing") {
    if (!job.conflictItemId) {
      throw new Error("CONFLICT_TARGET_MISSING");
    }
    const duplicateItem = await getItemOr404(job.itemId);
    const targetItem = await getItemOr404(job.conflictItemId);
    if (!targetItem) {
      throw new Error("CONFLICT_TARGET_NOT_FOUND");
    }

    if (duplicateItem) {
      // If target item has no ROM yet and duplicate has a ROM, move the ROM record over
      if (!targetItem.romFile && duplicateItem.romFile) {
        const dupRom = duplicateItem.romFile;
        await db.delete(romFiles).where(eq(romFiles.id, dupRom.id));
        await db.insert(romFiles).values({
          itemId: targetItem.id,
          storagePath: dupRom.storagePath,
          originalFilename: dupRom.originalFilename,
          crc32: dupRom.crc32,
          md5: dupRom.md5,
          sha1: dupRom.sha1,
          size: dupRom.size,
        });
        clearPatchedCache(targetItem.id);
        await db
          .update(items)
          .set({ updatedAt: now })
          .where(eq(items.id, targetItem.id));

        // Delete duplicate item's non-ROM assets without unlinking the transferred ROM
        deleteItemFiles({
          ...duplicateItem,
          romFile: null,
        });
      } else {
        deleteItemFiles(duplicateItem);
      }

      await db.delete(items).where(eq(items.id, duplicateItem.id));
    }

    await db.delete(scrapeQueue).where(eq(scrapeQueue.id, jobId));
    return {
      ok: true,
      action: "merge_into_existing",
      mergedIntoItemId: targetItem.id,
    };
  }

  // `retry_scrape`
  const customQuery = input.query?.trim() || null;
  await db
    .update(scrapeQueue)
    .set({
      status: "pending",
      conflictItemId: null,
      reason: null,
      searchQuery: customQuery,
      attempts: 0,
      error: null,
      updatedAt: now,
    })
    .where(eq(scrapeQueue.id, jobId));

  if (queueOptions.autoRun) {
    kickScrapeQueueWorker();
  }

  return { ok: true, action: "retry_scrape" };
}

export async function clearCompletedImportJobs(): Promise<{ deleted: number }> {
  const deleted = await db
    .delete(scrapeQueue)
    .where(eq(scrapeQueue.status, "completed"))
    .returning({ id: scrapeQueue.id });
  return { deleted: deleted.length };
}

export async function dismissProblemImportJobs(): Promise<{ deleted: number }> {
  const deleted = await db
    .delete(scrapeQueue)
    .where(inArray(scrapeQueue.status, ["failed", "unmatched", "conflict"]))
    .returning({ id: scrapeQueue.id });
  return { deleted: deleted.length };
}
