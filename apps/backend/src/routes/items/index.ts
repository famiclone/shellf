import { eq } from "drizzle-orm";
import { Hono } from "hono";
import {
  canonicalizeGameTitle,
  createItemSchema,
  normalizeCatalogId,
  normalizeTagNames,
  updateItemSchema,
} from "@shellf/shared";
import { db } from "../../db";
import {
  groups,
  items,
  itemTags,
  kinds,
  scrapedMetadata,
  tags,
} from "../../db/schema";
import { matchesItemSearch } from "../../lib/item-search";
import { deleteItemFiles } from "../../lib/storage";
import {
  resolveTagIds,
  shapeItemWithTags,
  syncItemTags,
} from "../../lib/tags";
import { bulkImportRoutes } from "./bulk-import";
import { getItemOr404 } from "./helpers";
import { mediaRoutes } from "./media";
import { patchRoutes } from "./patches";
import { quickAddRoutes } from "./quick-add";
import { romRoutes } from "./roms";
import { saveRoutes } from "./saves";
import { scrapeRoutes } from "./scrape";

export const itemRoutes = new Hono();

itemRoutes.get("/", async (c) => {
  const groupId = c.req.query("groupId") ?? c.req.query("platformId");
  const search = c.req.query("search");
  const tagSlug = c.req.query("tag");
  const tagIdParam = c.req.query("tagId");
  const isOwnedParam = c.req.query("isOwned");
  const isOwnedFilter =
    isOwnedParam === "true" || isOwnedParam === "1"
      ? true
      : isOwnedParam === "false" || isOwnedParam === "0"
        ? false
        : undefined;

  let tagItemIds: number[] | null = null;
  if (tagIdParam || tagSlug) {
    const tagRow = tagIdParam
      ? await db.query.tags.findFirst({ where: eq(tags.id, Number(tagIdParam)) })
      : await db.query.tags.findFirst({ where: eq(tags.slug, tagSlug!) });
    if (!tagRow) return c.json([]);
    const links = await db
      .select({ itemId: itemTags.itemId })
      .from(itemTags)
      .where(eq(itemTags.tagId, tagRow.id));
    tagItemIds = links.map((l) => l.itemId);
    if (!tagItemIds.length) return c.json([]);
  }

  const allItems = await db.query.items.findMany({
    where: (fields, { eq: eqFn, and: andFn, inArray: inArr }) => {
      const parts = [];
      if (groupId) parts.push(eqFn(fields.groupId, Number(groupId)));
      if (isOwnedFilter !== undefined) parts.push(eqFn(fields.isOwned, isOwnedFilter));
      if (tagItemIds) parts.push(inArr(fields.id, tagItemIds));
      if (!parts.length) return undefined;
      return parts.length === 1 ? parts[0]! : andFn(...parts);
    },
    with: {
      kind: true,
      group: true,
      romFile: true,
      mediaAssets: true,
      scrapedMetadata: true,
      itemTags: { with: { tag: true } },
    },
    orderBy: (g, { desc }) => [desc(g.updatedAt)],
  });

  const filtered = search
    ? allItems.filter((g) => matchesItemSearch(g, search))
    : allItems;

  return c.json(filtered.map(shapeItemWithTags));
});

itemRoutes.post("/", async (c) => {
  const body = await c.req.json();
  const parsed = createItemSchema.safeParse(body);
  if (!parsed.success) {
    return c.json({ error: parsed.error.flatten() }, 400);
  }

  const groupId = parsed.data.groupId ?? parsed.data.platformId!;
  const [group] = await db.select().from(groups).where(eq(groups.id, groupId));
  if (!group) return c.json({ error: "Групу не знайдено" }, 404);

  let kindId = parsed.data.kindId ?? group.kindId ?? null;
  if (!kindId) {
    const [gameKind] = await db
      .select()
      .from(kinds)
      .where(eq(kinds.slug, "game"));
    kindId = gameKind?.id ?? null;
  }
  if (!kindId) return c.json({ error: "Kind не знайдено" }, 404);

  const [kind] = await db.select().from(kinds).where(eq(kinds.id, kindId));
  if (!kind) return c.json({ error: "Kind не знайдено" }, 404);

  const {
    platformId: _platformId,
    groupId: _groupId,
    kindId: _kindId,
    tagIds,
    tags: tagNames,
    genres,
    ...rest
  } = parsed.data;

  const isOwned = parsed.data.isOwned ?? false;
  const currency =
    parsed.data.currency !== undefined
      ? parsed.data.currency
      : isOwned
        ? "UAH"
        : null;

  const [created] = await db
    .insert(items)
    .values({
      ...rest,
      canonicalTitle: canonicalizeGameTitle(rest.title),
      isOwned,
      currency,
      condition: parsed.data.condition ?? null,
      purchasePrice: parsed.data.purchasePrice ?? null,
      purchaseDate: parsed.data.purchaseDate ?? null,
      catalogId: normalizeCatalogId(parsed.data.catalogId),
      altTitle: parsed.data.altTitle?.trim() || null,
      groupId,
      kindId,
      isPirate: parsed.data.isPirate ?? false,
      updatedAt: new Date().toISOString(),
    })
    .returning();

  const resolvedTagIds = await resolveTagIds({
    tagIds,
    tagNames: [...(tagNames ?? []), ...(genres ?? [])],
  });
  await syncItemTags(created!.id, resolvedTagIds);

  const item = await getItemOr404(created!.id);
  return c.json(item, 201);
});

// Mount static subroutes before `/:id` so `/bulk-import` and `/scrape-preview` take precedence
itemRoutes.route("/bulk-import", bulkImportRoutes);
itemRoutes.route("/", quickAddRoutes);
itemRoutes.route("/", scrapeRoutes);

itemRoutes.get("/:id", async (c) => {
  const id = Number(c.req.param("id"));
  const item = await getItemOr404(id);
  if (!item) return c.json({ error: "Айтем не знайдено" }, 404);
  return c.json(item);
});

itemRoutes.patch("/:id", async (c) => {
  const id = Number(c.req.param("id"));
  const body = await c.req.json();
  const parsed = updateItemSchema.safeParse(body);
  if (!parsed.success) {
    return c.json({ error: parsed.error.flatten() }, 400);
  }

  const {
    marketPrice,
    description,
    coverUrl,
    platformId: _platformId,
    tagIds,
    tags: tagNames,
    genres,
    ...itemData
  } = parsed.data;

  const patchValues: Partial<typeof items.$inferInsert> = {
    updatedAt: new Date().toISOString(),
  };
  if (itemData.title !== undefined) {
    patchValues.title = itemData.title;
    patchValues.canonicalTitle = canonicalizeGameTitle(itemData.title);
  }
  if (itemData.isOwned !== undefined) patchValues.isOwned = itemData.isOwned;
  if (itemData.region !== undefined) patchValues.region = itemData.region;
  if (itemData.purchasePrice !== undefined) {
    patchValues.purchasePrice = itemData.purchasePrice;
  }
  if (itemData.currency !== undefined) patchValues.currency = itemData.currency;
  if (itemData.purchaseDate !== undefined) {
    patchValues.purchaseDate = itemData.purchaseDate;
  }
  if (itemData.condition !== undefined) patchValues.condition = itemData.condition;
  if (itemData.isPirate !== undefined) {
    patchValues.isPirate = itemData.isPirate ?? false;
  }
  if (itemData.notes !== undefined) patchValues.notes = itemData.notes;
  if (itemData.catalogId !== undefined) {
    patchValues.catalogId = normalizeCatalogId(itemData.catalogId);
  }
  if (itemData.altTitle !== undefined) {
    patchValues.altTitle = itemData.altTitle?.trim() || null;
  }
  if (itemData.coverRotation !== undefined) {
    patchValues.coverRotation = itemData.coverRotation;
  }
  if (itemData.customMeta !== undefined) {
    patchValues.customMeta = itemData.customMeta;
  }
  const nextGroupId = itemData.groupId ?? _platformId;
  if (nextGroupId !== undefined) patchValues.groupId = nextGroupId;

  const [updated] = await db
    .update(items)
    .set(patchValues)
    .where(eq(items.id, id))
    .returning();

  if (!updated) return c.json({ error: "Айтем не знайдено" }, 404);

  if (tagIds !== undefined || tagNames !== undefined || genres !== undefined) {
    const resolvedTagIds = await resolveTagIds({
      tagIds: tagIds ?? undefined,
      tagNames: normalizeTagNames([...(tagNames ?? []), ...(genres ?? [])]),
    });
    await syncItemTags(id, resolvedTagIds);
  }

  if (
    marketPrice !== undefined ||
    description !== undefined ||
    coverUrl !== undefined ||
    itemData.condition !== undefined
  ) {
    const existing = await db.query.scrapedMetadata.findFirst({
      where: eq(scrapedMetadata.itemId, id),
    });
    const scrapedPatch: Partial<typeof scrapedMetadata.$inferInsert> = {};
    if (marketPrice !== undefined) {
      scrapedPatch.marketPrice = marketPrice;
      scrapedPatch.marketPriceSyncedAt = new Date().toISOString();
    }
    if (description !== undefined) scrapedPatch.description = description;
    if (coverUrl !== undefined) {
      scrapedPatch.coverUrl = coverUrl;
    } else if (itemData.condition !== undefined && existing?.media) {
      const wantsCartArt =
        itemData.condition === "cart_only" || itemData.condition === "loose";
      const nextCover = wantsCartArt
        ? existing.media.support2dUrl
        : existing.media.box2dUrl;
      if (nextCover && nextCover !== existing.coverUrl) {
        scrapedPatch.coverUrl = nextCover;
      }
    }

    if (Object.keys(scrapedPatch).length > 0) {
      if (existing) {
        await db
          .update(scrapedMetadata)
          .set(scrapedPatch)
          .where(eq(scrapedMetadata.itemId, id));
      } else {
        await db.insert(scrapedMetadata).values({
          itemId: id,
          ...scrapedPatch,
        });
      }
    }
  }

  const item = await getItemOr404(id);
  return c.json(item);
});

itemRoutes.delete("/:id", async (c) => {
  const id = Number(c.req.param("id"));
  const item = await getItemOr404(id);
  if (!item) return c.json({ error: "Айтем не знайдено" }, 404);

  deleteItemFiles(item);

  const [deleted] = await db.delete(items).where(eq(items.id, id)).returning();
  if (!deleted) return c.json({ error: "Айтем не знайдено" }, 404);
  return c.json({ ok: true });
});

itemRoutes.route("/", mediaRoutes);
itemRoutes.route("/", romRoutes);
itemRoutes.route("/", patchRoutes);
itemRoutes.route("/", saveRoutes);
