import { eq, inArray } from "drizzle-orm";
import { Hono } from "hono";
import {
  normalizeCatalogId,
  priceForCondition,
  scrapePreviewSchema,
  type GameCondition,
  type Region,
} from "@shellf/shared";
import { db } from "../../db";
import { groups, items, kinds, scrapedMetadata, scrapeQueue } from "../../db/schema";
import { enrichMetadataWithFallbacks } from "../../lib/metadata-enricher";
import { enqueueScrapeJob } from "../../lib/scrape-queue";
import {
  isRemoteHttpUrl,
  localizeScrapedMedia,
} from "../../lib/scraped-media-cache";
import {
  consoleNameForGroupSlug,
  lookupProduct,
  PriceChartingError,
} from "../../lib/pricecharting";
import {
  lookupByHash,
  lookupBySerial,
  lookupByTitle,
  type ScreenScraperResult,
} from "../../lib/screenscraper";
import { attachTagNames } from "../../lib/tags";
import { getItemOr404, itemHasFeature, type ItemWithRelations } from "./helpers";

export async function saveScreenScraperResult(
  item: ItemWithRelations,
  result: ScreenScraperResult,
  existing?: typeof scrapedMetadata.$inferSelect | null,
) {
  const itemId = item.id;
  const wantsCartArt =
    item.condition === "cart_only" || item.condition === "loose";
  const mergedMedia = {
    box2dUrl: result.media?.box2dUrl ?? existing?.media?.box2dUrl ?? null,
    support2dUrl:
      result.media?.support2dUrl ?? existing?.media?.support2dUrl ?? null,
    marqueeUrl: result.media?.marqueeUrl ?? existing?.media?.marqueeUrl ?? null,
    screenshotUrl:
      result.media?.screenshotUrl ?? existing?.media?.screenshotUrl ?? null,
    titleScreenUrl:
      result.media?.titleScreenUrl ?? existing?.media?.titleScreenUrl ?? null,
  };
  const nextCoverUrl = wantsCartArt
    ? (mergedMedia.support2dUrl ?? existing?.coverUrl ?? result.coverUrl ?? null)
    : (result.coverUrl ?? mergedMedia.box2dUrl ?? existing?.coverUrl ?? mergedMedia.support2dUrl ?? null);

  const localized = await localizeScrapedMedia(itemId, {
    coverUrl: nextCoverUrl,
    media: mergedMedia,
  });

  const values = {
    source: "screenscraper" as const,
    externalId: result.externalId ?? existing?.externalId ?? null,
    title: result.title ?? existing?.title ?? null,
    description: result.description ?? existing?.description ?? null,
    coverUrl: localized.coverUrl ?? existing?.coverUrl ?? null,
    developer: result.developer ?? existing?.developer ?? null,
    publisher: result.publisher ?? existing?.publisher ?? null,
    releaseDate: result.releaseDate ?? existing?.releaseDate ?? null,
    players: result.players ?? existing?.players ?? null,
    rating: result.rating ?? existing?.rating ?? null,
    media: localized.media ?? mergedMedia,
    rawPayload: result.rawPayload,
    syncedAt: new Date().toISOString(),
  };

  if (existing) {
    await db
      .update(scrapedMetadata)
      .set(values)
      .where(eq(scrapedMetadata.itemId, itemId));
  } else {
    await db.insert(scrapedMetadata).values({ itemId, ...values });
  }

  const itemPatch: Partial<typeof items.$inferInsert> = {};
  if (!item.region && result.detectedRegion) {
    itemPatch.region = result.detectedRegion;
  }
  if (!item.altTitle && result.altTitle) {
    itemPatch.altTitle = result.altTitle;
  }
  if (Object.keys(itemPatch).length > 0) {
    await db
      .update(items)
      .set({
        ...itemPatch,
        updatedAt: new Date().toISOString(),
      })
      .where(eq(items.id, itemId));
  }

  if (result.genres.length > 0) {
    await attachTagNames(itemId, result.genres);
  }
}

export async function scrapeItemFromSources(item: ItemWithRelations) {
  const systemShortName = item.group?.slug ?? "";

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
    const byTitle = await lookupByTitle({
      title: item.title,
      systemShortName,
      region: item.region,
    });
    if (byTitle) return byTitle;

    if (item.region) {
      const byTitleNoRegion = await lookupByTitle({
        title: item.title,
        systemShortName,
      });
      if (byTitleNoRegion) return byTitleNoRegion;
    }
  }

  if (item.altTitle?.trim()) {
    const byAltTitle = await lookupByTitle({
      title: item.altTitle,
      systemShortName,
    });
    if (byAltTitle) return byAltTitle;
  }

  return undefined;
}

export async function localizeAllRemoteScrapedMedia(): Promise<{
  checked: number;
  updated: number;
}> {
  const rows = await db
    .select({
      itemId: scrapedMetadata.itemId,
      coverUrl: scrapedMetadata.coverUrl,
      media: scrapedMetadata.media,
    })
    .from(scrapedMetadata);

  const candidates = rows.filter((row) => {
    if (isRemoteHttpUrl(row.coverUrl)) return true;
    const m = row.media;
    if (!m) return false;
    return (
      isRemoteHttpUrl(m.box2dUrl) ||
      isRemoteHttpUrl(m.support2dUrl) ||
      isRemoteHttpUrl(m.marqueeUrl) ||
      isRemoteHttpUrl(m.screenshotUrl) ||
      isRemoteHttpUrl(m.titleScreenUrl)
    );
  });

  if (candidates.length === 0) {
    return { checked: 0, updated: 0 };
  }

  let updated = 0;
  let nextIdx = 0;
  const worker = async () => {
    while (nextIdx < candidates.length) {
      const row = candidates[nextIdx++]!;
      const localized = await localizeScrapedMedia(row.itemId, {
        coverUrl: row.coverUrl,
        media: row.media,
      });
      const coverChanged = localized.coverUrl !== row.coverUrl;
      const mediaChanged =
        JSON.stringify(localized.media ?? null) !==
        JSON.stringify(row.media ?? null);
      if (coverChanged || mediaChanged) {
        await db
          .update(scrapedMetadata)
          .set({
            coverUrl: localized.coverUrl,
            ...(row.media ? { media: localized.media } : {}),
          })
          .where(eq(scrapedMetadata.itemId, row.itemId));
        updated++;
      }
    }
  };

  await Promise.all(
    Array.from({ length: Math.min(4, candidates.length) }, () => worker()),
  );

  if (updated > 0) {
    console.log(
      `[scraped-media] Localized images for ${updated}/${candidates.length} existing items`,
    );
  }
  return { checked: candidates.length, updated };
}

export const scrapeRoutes = new Hono();

scrapeRoutes.post("/localize-media", async (c) => {
  const result = await localizeAllRemoteScrapedMedia();
  return c.json(result);
});

scrapeRoutes.post("/enqueue-missing-metadata", async (c) => {
  const allItems = await db
    .select({
      id: items.id,
      kindId: items.kindId,
      condition: items.condition,
      altTitle: items.altTitle,
      region: items.region,
    })
    .from(items);
  const allKinds = await db.select().from(kinds);
  const scrapableKindIds = new Set(
    allKinds
      .filter((k) => Boolean(k.features?.scrape))
      .map((k) => k.id),
  );

  const metaRows = await db
    .select({
      itemId: scrapedMetadata.itemId,
      source: scrapedMetadata.source,
      externalId: scrapedMetadata.externalId,
      description: scrapedMetadata.description,
      coverUrl: scrapedMetadata.coverUrl,
      developer: scrapedMetadata.developer,
      publisher: scrapedMetadata.publisher,
      releaseDate: scrapedMetadata.releaseDate,
      media: scrapedMetadata.media,
    })
    .from(scrapedMetadata);
  const metaByItem = new Map(metaRows.map((m) => [m.itemId, m]));

  const activeJobs = await db
    .select({ itemId: scrapeQueue.itemId })
    .from(scrapeQueue)
    .where(inArray(scrapeQueue.status, ["pending", "processing"]));
  const activeItemIds = new Set(activeJobs.map((j) => j.itemId));

  let queued = 0;
  let skipped = 0;

  for (const row of allItems) {
    if (!scrapableKindIds.has(row.kindId) || activeItemIds.has(row.id)) {
      skipped++;
      continue;
    }
    const meta = metaByItem.get(row.id);
    const wantsCart =
      row.condition === "cart_only" || row.condition === "loose";
    const hasRightArt = wantsCart
      ? Boolean(meta?.media?.support2dUrl || meta?.coverUrl)
      : Boolean(meta?.media?.box2dUrl || meta?.coverUrl);
    const hasCompleteMeta =
      meta &&
      hasRightArt &&
      Boolean(meta.description) &&
      Boolean(meta.developer) &&
      Boolean(meta.publisher) &&
      Boolean(meta.releaseDate) &&
      (row.region !== "NTSC-J" || Boolean(row.altTitle));
    if (hasCompleteMeta) {
      skipped++;
      continue;
    }

    await enqueueScrapeJob({ itemId: row.id });
    queued++;
  }

  return c.json({ queued, skipped });
});

scrapeRoutes.post("/cancel-scrape-queue", async (c) => {
  const deleted = await db
    .delete(scrapeQueue)
    .where(eq(scrapeQueue.status, "pending"))
    .returning({ id: scrapeQueue.id });
  return c.json({ cancelled: deleted.length });
});

scrapeRoutes.post("/scrape-preview", async (c) => {
  const body = await c.req.json();
  const parsed = scrapePreviewSchema.safeParse(body);
  if (!parsed.success) {
    return c.json({ error: parsed.error.flatten() }, 400);
  }

  const [group] = await db
    .select()
    .from(groups)
    .where(eq(groups.id, parsed.data.groupId));
  if (!group) return c.json({ error: "Групу не знайдено" }, 404);

  const catalogId = normalizeCatalogId(parsed.data.catalogId);
  const title = parsed.data.title?.trim() ?? "";
  if (!catalogId && !title) {
    return c.json({ error: "Вкажіть код продукту або назву" }, 400);
  }

  try {
    const result = catalogId
      ? await lookupBySerial({
          serial: catalogId,
          systemShortName: group.slug,
          region: parsed.data.region,
        })
      : await lookupByTitle({
          title,
          systemShortName: group.slug,
          region: parsed.data.region,
        });

    if (!result) {
      return c.json({ error: "Гру не знайдено в ScreenScraper" }, 404);
    }

    return c.json({
      externalId: result.externalId,
      title: result.title,
      description: result.description,
      coverUrl: result.coverUrl,
      genres: result.genres,
      developer: result.developer,
      publisher: result.publisher,
      releaseDate: result.releaseDate,
      players: result.players,
      rating: result.rating,
      media: result.media,
    });
  } catch (err) {
    console.error("[scrape-preview]", err);
    const message = err instanceof Error ? err.message : "Помилка ScreenScraper";
    return c.json({ error: message }, 502);
  }
});

scrapeRoutes.post("/:id/prices/sync", async (c) => {
  const id = Number(c.req.param("id"));
  const item = await getItemOr404(id);
  if (!item) return c.json({ error: "Айтем не знайдено" }, 404);

  const region = (item.region as Region | null) ?? null;
  const consoleName =
    consoleNameForGroupSlug(item.group?.slug, region) ?? item.group?.name ?? null;

  try {
    const pc = await lookupProduct({
      title: item.title,
      groupSlug: item.group?.slug,
      region,
      consoleName,
    });

    const marketPrice =
      priceForCondition(pc, item.condition as GameCondition | null) ??
      pc.cib ??
      pc.loose ??
      pc.newPrice ??
      null;
    const marketPriceSyncedAt = pc.syncedAt;
    const existing = item.scrapedMetadata;

    if (existing) {
      await db
        .update(scrapedMetadata)
        .set({
          pricecharting: pc,
          marketPrice,
          marketPriceSyncedAt,
        })
        .where(eq(scrapedMetadata.itemId, id));
    } else {
      await db.insert(scrapedMetadata).values({
        itemId: id,
        source: "pricecharting",
        pricecharting: pc,
        marketPrice,
        marketPriceSyncedAt,
      });
    }

    const updated = await getItemOr404(id);
    return c.json(updated);
  } catch (err) {
    if (err instanceof PriceChartingError) {
      return c.json({ error: err.message }, 400);
    }
    throw err;
  }
});

scrapeRoutes.post("/:id/scrape", async (c) => {
  const id = Number(c.req.param("id"));
  const item = await getItemOr404(id);
  if (!item) return c.json({ error: "Айтем не знайдено" }, 404);
  if (!itemHasFeature(item, "scrape")) {
    return c.json({ error: "Scrape не підтримується для цього kind" }, 400);
  }

  let ssResult: ScreenScraperResult | undefined;
  let ssError: unknown = null;
  try {
    ssResult = await scrapeItemFromSources(item);
  } catch (err) {
    ssError = err;
    console.warn("[scrape] ScreenScraper failed:", err instanceof Error ? err.message : err);
  }

  const merged = await enrichMetadataWithFallbacks(item, ssResult);
  if (!merged) {
    if (ssError) {
      const msg = ssError instanceof Error ? ssError.message : "Помилка ScreenScraper";
      return c.json({ error: msg }, 502);
    }
    return c.json({ error: "Айтем не знайдено в ScreenScraper, IGDB або FamiWiki" }, 404);
  }

  try {
    const existing = item.scrapedMetadata;
    const localized = await localizeScrapedMedia(id, {
      coverUrl: merged.coverUrl,
      media: merged.media,
    });
    const values = {
      source: merged.source,
      externalId: merged.externalId,
      title: merged.title,
      description: merged.description,
      coverUrl: localized.coverUrl ?? existing?.coverUrl ?? null,
      developer: merged.developer,
      publisher: merged.publisher,
      releaseDate: merged.releaseDate,
      players: merged.players,
      rating: merged.rating,
      media: localized.media ?? merged.media,
      rawPayload: merged.rawPayload,
      syncedAt: new Date().toISOString(),
    };
    if (existing) {
      await db
        .update(scrapedMetadata)
        .set(values)
        .where(eq(scrapedMetadata.itemId, id));
    } else {
      await db.insert(scrapedMetadata).values({ itemId: id, ...values });
    }

    const itemPatch: Partial<typeof items.$inferInsert> = {};
    if (!item.region && merged.detectedRegion) {
      itemPatch.region = merged.detectedRegion;
    }
    if (!item.altTitle && merged.altTitle) {
      itemPatch.altTitle = merged.altTitle;
    }
    if (Object.keys(itemPatch).length > 0) {
      await db
        .update(items)
        .set({ ...itemPatch, updatedAt: new Date().toISOString() })
        .where(eq(items.id, id));
    }
    if (merged.genres.length > 0) {
      await attachTagNames(id, merged.genres);
    }

    const updated = await getItemOr404(id);
    return c.json(updated);
  } catch (err) {
    console.error("[scrape]", err);
    const message = err instanceof Error ? err.message : "Помилка скрейпінгу";
    return c.json({ error: message }, 502);
  }
});
