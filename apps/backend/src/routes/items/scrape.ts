import { eq } from "drizzle-orm";
import { Hono } from "hono";
import {
  normalizeCatalogId,
  priceForCondition,
  scrapePreviewSchema,
  type GameCondition,
  type Region,
} from "@shellf/shared";
import { db } from "../../db";
import { groups, items, scrapedMetadata } from "../../db/schema";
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
  const nextCoverUrl = wantsCartArt
    ? (result.media?.support2dUrl ?? existing?.coverUrl ?? result.coverUrl)
    : (result.coverUrl ?? existing?.coverUrl ?? result.media?.support2dUrl ?? null);

  const values = {
    source: "screenscraper" as const,
    externalId: result.externalId,
    title: result.title,
    description: result.description,
    coverUrl: nextCoverUrl,
    developer: result.developer,
    publisher: result.publisher,
    releaseDate: result.releaseDate,
    players: result.players,
    rating: result.rating,
    media: result.media,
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

export const scrapeRoutes = new Hono();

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

  try {
    const result = await scrapeItemFromSources(item);

    if (!result) {
      return c.json({ error: "Айтем не знайдено в ScreenScraper" }, 404);
    }

    await saveScreenScraperResult(item, result, item.scrapedMetadata);

    const updated = await getItemOr404(id);
    return c.json(updated);
  } catch (err) {
    console.error("[scrape]", err);
    const message = err instanceof Error ? err.message : "Помилка ScreenScraper";
    return c.json({ error: message }, 502);
  }
});
