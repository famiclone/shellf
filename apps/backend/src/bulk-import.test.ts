import { afterAll, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type {
  BulkImportResponse,
  ImportQueueStatusResponse,
  Item,
} from "@shellf/shared";

const tempDataDir = mkdtempSync(join(tmpdir(), "shellf-bulk-test-"));
process.env.NODE_ENV = "test";
process.env.DATABASE_URL = ":memory:";
process.env.DATA_DIR = tempDataDir;

const { app } = await import("./index");
const { db } = await import("./db");
const { groups, items, kinds, mediaAssets, romFiles, scrapedMetadata, scrapeQueue } =
  await import("./db/schema");
const { configureScrapeQueue, drainScrapeQueue } = await import(
  "./lib/scrape-queue"
);

let nesGroupId = 0;

beforeAll(async () => {
  const [gameKind] = await db
    .insert(kinds)
    .values({
      slug: "game",
      name: "Game",
      isSystem: true,
      features: {
        emulator: true,
        rom: true,
        patches: true,
        saves: true,
        scrape: true,
      },
    })
    .onConflictDoNothing()
    .returning();

  const effectiveKind =
    gameKind ?? (await db.query.kinds.findFirst({ where: (k, { eq }) => eq(k.slug, "game") }))!;

  const [nesGroup] = await db
    .insert(groups)
    .values({
      name: "Nintendo Entertainment System",
      slug: "nes",
      emulatorCore: "nes",
      kindId: effectiveKind.id,
    })
    .returning();

  nesGroupId = nesGroup!.id;
});

beforeEach(async () => {
  await db.delete(scrapeQueue);
  await db.delete(mediaAssets);
  await db.delete(scrapedMetadata);
  await db.delete(romFiles);
  await db.delete(items);
  configureScrapeQueue({
    autoRun: false,
    retryBaseDelayMs: 5,
    scrapeImpl: undefined,
    downloadCoverImpl: async () => {},
  });
});

afterAll(() => {
  try {
    rmSync(tempDataDir, { recursive: true, force: true });
  } catch {
    // ignore cleanup errors
  }
});

async function postBulkChunk(
  entries: Array<{ name: string; content: string | Uint8Array; groupId?: number }>,
): Promise<BulkImportResponse> {
  const fd = new FormData();
  const metadata = entries.map((e) => ({
    groupId: e.groupId ?? nesGroupId,
    relativePath: e.name,
  }));
  for (const e of entries) {
    const part: BlobPart =
      typeof e.content === "string"
        ? e.content
        : new Uint8Array(e.content);
    fd.append("files", new File([part], e.name));
  }
  fd.append("metadata", JSON.stringify(metadata));

  const res = await app.request("/api/items/bulk-import", {
    method: "POST",
    body: fd,
  });
  expect(res.status).toBe(201);
  return (await res.json()) as BulkImportResponse;
}

describe("Bulk ROM Import, Deduplication & Scrape Queue", () => {
  test("Stage 1: Exact SHA1 duplicate ROM uploaded twice is skipped_exact_duplicate", async () => {
    const first = await postBulkChunk([
      { name: "Super Mario Bros. (USA).nes", content: "NES_ROM_PAYLOAD_SMB1" },
    ]);
    expect(first.summary.created).toBe(1);
    const createdId = first.results[0]!.itemId!;

    const itemRes = await app.request(`/api/items/${createdId}`);
    const createdItem = (await itemRes.json()) as Item;
    expect(createdItem.isOwned).toBe(false);
    expect(createdItem.region).toBe("NTSC-U");

    const second = await postBulkChunk([
      { name: "SMB_Copy_Renamed.nes", content: "NES_ROM_PAYLOAD_SMB1" },
    ]);
    expect(second.summary.skippedExactDuplicate).toBe(1);
    expect(second.results[0]?.status).toBe("skipped_exact_duplicate");
    expect(second.results[0]?.itemId).toBe(createdId);
  });

  test("Stage 2A: Physical-only item (isOwned = true, no ROM) attaches matching dropped ROM", async () => {
    const createRes = await app.request("/api/items", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        title: "The Legend of Zelda",
        groupId: nesGroupId,
        isOwned: true,
        region: "NTSC-U",
        condition: "cib",
      }),
    });
    expect(createRes.status).toBe(201);
    const physicalItem = (await createRes.json()) as Item;
    expect(physicalItem.romFile).toBeNull();

    const imported = await postBulkChunk([
      {
        name: "Legend of Zelda, The (USA).nes",
        content: "ZELDA_ROM_BYTES_UNIQUE",
      },
    ]);

    expect(imported.summary.attachedToExisting).toBe(1);
    expect(imported.results[0]?.status).toBe("attached_to_existing");
    expect(imported.results[0]?.itemId).toBe(physicalItem.id);

    const afterRes = await app.request(`/api/items/${physicalItem.id}`);
    const updatedItem = (await afterRes.json()) as Item;
    expect(updatedItem.isOwned).toBe(true);
    expect(updatedItem.romFile?.originalFilename).toBe(
      "Legend of Zelda, The (USA).nes",
    );

    const allItemsRes = await app.request(`/api/items?groupId=${nesGroupId}`);
    const allItems = (await allItemsRes.json()) as Item[];
    expect(allItems.length).toBe(1);
  });

  test("Stage 2B & Queue Resolution: Fuzzy typo ('Contra' vs 'Contraa') flags conflict and supports merge_into_existing & keep_both", async () => {
    const batch = await postBulkChunk([
      { name: "Contra.nes", content: "CONTRA_CLEAN_DUMP_V1" },
      { name: "Contraa.nes", content: "CONTRA_ALT_DUMP_V2" },
    ]);

    expect(batch.summary.created).toBe(1);
    expect(batch.summary.flaggedConflict).toBe(1);

    const baseItemId = batch.results[0]!.itemId!;
    const conflictResult = batch.results[1]!;
    expect(conflictResult.status).toBe("flagged_conflict");
    expect(conflictResult.conflictItemId).toBe(baseItemId);

    const statusRes = await app.request("/api/import-queue/status");
    const queueStatus = (await statusRes.json()) as ImportQueueStatusResponse;
    expect(queueStatus.counts.conflict).toBe(1);
    expect(queueStatus.problemJobs[0]?.conflictItemId).toBe(baseItemId);

    // Resolve via `merge_into_existing` -> deletes duplicate item & conflict row
    const resolveRes = await app.request(
      `/api/import-queue/${conflictResult.jobId}/resolve`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "merge_into_existing" }),
      },
    );
    expect(resolveRes.status).toBe(200);

    const remainingRes = await app.request(`/api/items?groupId=${nesGroupId}`);
    const remaining = (await remainingRes.json()) as Item[];
    expect(remaining.length).toBe(1);
    expect(remaining[0]?.id).toBe(baseItemId);

    // Upload another near-duplicate and resolve via `keep_both`
    const secondConflict = await postBulkChunk([
      { name: "Contra (Rev 1).nes", content: "CONTRA_REV1_BYTES" },
    ]);
    expect(secondConflict.results[0]?.status).toBe("flagged_conflict");
    const keepJobId = secondConflict.results[0]!.jobId!;

    const keepRes = await app.request(`/api/import-queue/${keepJobId}/resolve`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "keep_both" }),
    });
    expect(keepRes.status).toBe(200);

    const afterKeepStatus = (await (
      await app.request("/api/import-queue/status")
    ).json()) as ImportQueueStatusResponse;
    expect(afterKeepStatus.counts.conflict).toBe(0);
    expect(afterKeepStatus.counts.pending).toBe(2);
  });

  test("Stage 3: Background scrape worker detects post-scrape externalId duplicates, handles unmatched + retry_scrape", async () => {
    const uploaded = await postBulkChunk([
      { name: "Probotector_Custom.nes", content: "ROM_A_BYTES" },
      { name: "Gryzor_AltName.nes", content: "ROM_B_BYTES" },
      { name: "Unknown_Homebrew_Demo.nes", content: "ROM_C_BYTES" },
    ]);
    expect(uploaded.summary.created).toBe(3);

    configureScrapeQueue({
      autoRun: false,
      downloadCoverImpl: async () => {},
      scrapeImpl: async (item, searchQuery) => {
        if (searchQuery === "Homebrew Official Title") {
          return {
            externalId: "99999",
            title: "Homebrew Official Title",
            description: "Found via manual query",
            coverUrl: "https://example.com/homebrew.png",
            genres: ["Action"],
            developer: "Indie Dev",
            publisher: "Indie Pub",
            releaseDate: "2024",
            year: 2024,
            players: "1",
            rating: 8.5,
            media: {
              box2dUrl: "https://example.com/homebrew.png",
              support2dUrl: null,
              marqueeUrl: null,
              screenshotUrl: null,
              titleScreenUrl: null,
            },
            detectedRegion: "NTSC-U",
            rawPayload: {},
          };
        }
        if (item.title.includes("Unknown_Homebrew")) {
          return null;
        }
        // Both Probotector_Custom and Gryzor_AltName resolve to ScreenScraper game ID "12345"
        return {
          externalId: "12345",
          title: "Contra",
          description: "Run and gun classic",
          coverUrl: "https://example.com/contra.png",
          genres: ["Action", "Shooter"],
          developer: "Konami",
          publisher: "Konami",
          releaseDate: "1988",
          year: 1988,
          players: "1-2",
          rating: 9.2,
          media: {
            box2dUrl: "https://example.com/contra.png",
            support2dUrl: null,
            marqueeUrl: null,
            screenshotUrl: null,
            titleScreenUrl: null,
          },
          detectedRegion: "NTSC-U",
          rawPayload: {},
        };
      },
    });

    await drainScrapeQueue();

    const status = (await (
      await app.request("/api/import-queue/status")
    ).json()) as ImportQueueStatusResponse;

    expect(status.counts.completed).toBe(1);
    expect(status.counts.conflict).toBe(1);
    expect(status.counts.unmatched).toBe(1);

    const postScrapeConflict = status.problemJobs.find(
      (j) => j.status === "conflict",
    );
    expect(postScrapeConflict?.reason).toBe("post_scrape_id_match");
    expect(postScrapeConflict?.conflictItemId).toBe(uploaded.results[0]?.itemId);

    const unmatchedJob = status.problemJobs.find(
      (j) => j.status === "unmatched",
    )!;
    const retryRes = await app.request(
      `/api/import-queue/${unmatchedJob.id}/resolve`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "retry_scrape",
          query: "Homebrew Official Title",
        }),
      },
    );
    expect(retryRes.status).toBe(200);

    await drainScrapeQueue();

    const afterRetry = (await (
      await app.request("/api/import-queue/status")
    ).json()) as ImportQueueStatusResponse;
    expect(afterRetry.counts.completed).toBe(2);
    expect(afterRetry.counts.unmatched).toBe(0);

    const clearRes = await app.request("/api/import-queue/clear-completed", {
      method: "POST",
    });
    expect(clearRes.status).toBe(200);
    const afterClear = (await (
      await app.request("/api/import-queue/status")
    ).json()) as ImportQueueStatusResponse;
    expect(afterClear.counts.completed).toBe(0);
    expect(afterClear.counts.conflict).toBe(1);
  });

  test("Resilience: Importing 105 ROMs in 10-file chunks creates digital-first items and drains background queue", async () => {
    const totalRoms = 105;
    for (let offset = 0; offset < totalRoms; offset += 10) {
      const sliceSize = Math.min(10, totalRoms - offset);
      const batch = Array.from({ length: sliceSize }, (_, idx) => {
        const num = offset + idx + 1;
        // Distinct words + unique bytes so none look like typos of each other
        const alphaTag = `Title_${String.fromCharCode(65 + (num % 26))}${String.fromCharCode(65 + (Math.floor(num / 26) % 26))}_${num * 97}`;
        return {
          name: `${alphaTag} (USA).nes`,
          content: `UNIQUE_ROM_BINARY_${num}_${"X".repeat(64)}`,
        };
      });
      const res = await postBulkChunk(batch);
      expect(res.summary.created).toBe(sliceSize);
    }

    const itemsRes = await app.request(`/api/items?groupId=${nesGroupId}`);
    const createdItems = (await itemsRes.json()) as Item[];
    expect(createdItems.length).toBe(105);
    expect(createdItems.every((it) => it.isOwned === false)).toBe(true);

    configureScrapeQueue({
      autoRun: false,
      downloadCoverImpl: async () => {},
      scrapeImpl: async (item) => ({
        externalId: `ext-${item.id}`,
        title: item.title,
        description: "Scraped description",
        coverUrl: null,
        genres: ["Action"],
        developer: "Studio",
        publisher: "Pub",
        releaseDate: "1990",
        year: 1990,
        players: "1",
        rating: 8.0,
        media: {
          box2dUrl: null,
          support2dUrl: null,
          marqueeUrl: null,
          screenshotUrl: null,
          titleScreenUrl: null,
        },
        detectedRegion: "NTSC-U",
        rawPayload: {},
      }),
    });

    await drainScrapeQueue();

    const finalStatus = (await (
      await app.request("/api/import-queue/status")
    ).json()) as ImportQueueStatusResponse;
    expect(finalStatus.counts.completed).toBe(105);
    expect(finalStatus.counts.pending).toBe(0);
  });
});
