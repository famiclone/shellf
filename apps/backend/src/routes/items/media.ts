import { readFileSync, writeFileSync } from "node:fs";
import { and, eq } from "drizzle-orm";
import { Hono } from "hono";
import type { MediaSource, MediaType } from "@shellf/shared";
import { db } from "../../db";
import { items, mediaAssets, scrapedMetadata } from "../../db/schema";
import {
  isScrapedMediaSlot,
  readScrapedMediaFile,
} from "../../lib/scraped-media-cache";
import {
  deleteStoredFile,
  ensureParentDir,
  fileExists,
  mediaPath,
  relativeToData,
  resolveFromData,
} from "../../lib/storage";
import { contentDisposition, getItemOr404 } from "./helpers";

export const mediaRoutes = new Hono();

/** Remove display cover: all box media + scraped ScreenScraper coverUrl. */
mediaRoutes.delete("/:id/cover", async (c) => {
  const id = Number(c.req.param("id"));
  const item = await getItemOr404(id);
  if (!item) return c.json({ error: "Айтем не знайдено" }, 404);

  const boxAssets = (item.mediaAssets ?? []).filter((m) => m.type === "box");
  for (const asset of boxAssets) {
    deleteStoredFile(asset.storagePath);
    await db.delete(mediaAssets).where(eq(mediaAssets.id, asset.id));
  }

  const existing = await db.query.scrapedMetadata.findFirst({
    where: eq(scrapedMetadata.itemId, id),
  });
  if (existing) {
    await db
      .update(scrapedMetadata)
      .set({ coverUrl: null })
      .where(eq(scrapedMetadata.itemId, id));
  }

  await db
    .update(items)
    .set({ updatedAt: new Date().toISOString() })
    .where(eq(items.id, id));

  const updated = await getItemOr404(id);
  return c.json(updated);
});

mediaRoutes.post("/:id/media", async (c) => {
  const id = Number(c.req.param("id"));
  const item = await getItemOr404(id);
  if (!item) return c.json({ error: "Айтем не знайдено" }, 404);

  const formData = await c.req.formData();
  const file = formData.get("file");
  const type = formData.get("type") as MediaType | null;
  const rawSource = formData.get("source");
  const source: MediaSource =
    rawSource === "scraped" ? "scraped" : "user_photo";
  if (!(file instanceof File)) {
    return c.json({ error: "Файл обов'язковий" }, 400);
  }
  if (!type || !["box", "manual", "photo"].includes(type)) {
    return c.json({ error: "Невірний тип медіа" }, 400);
  }

  if (c.req.query("replace") === "true") {
    const existingAssets = await db
      .select()
      .from(mediaAssets)
      .where(and(eq(mediaAssets.itemId, id), eq(mediaAssets.type, type)));
    for (const asset of existingAssets) {
      deleteStoredFile(asset.storagePath);
      await db.delete(mediaAssets).where(eq(mediaAssets.id, asset.id));
    }
  }

  const buffer = Buffer.from(await file.arrayBuffer());
  const filename = file.name || `${type}.bin`;
  const dest = mediaPath(id, filename);
  ensureParentDir(dest);
  writeFileSync(dest, buffer);

  const [asset] = await db
    .insert(mediaAssets)
    .values({
      itemId: id,
      type,
      source,
      storagePath: relativeToData(dest),
      mimeType: file.type || "application/octet-stream",
      originalFilename: filename,
    })
    .returning();

  await db
    .update(items)
    .set({ updatedAt: new Date().toISOString() })
    .where(eq(items.id, id));

  return c.json(asset, 201);
});

mediaRoutes.delete("/:id/media/:assetId", async (c) => {
  const itemId = Number(c.req.param("id"));
  const assetId = Number(c.req.param("assetId"));
  const [asset] = await db
    .select()
    .from(mediaAssets)
    .where(eq(mediaAssets.id, assetId));

  if (!asset || asset.itemId !== itemId) {
    return c.json({ error: "Медіа не знайдено" }, 404);
  }

  deleteStoredFile(asset.storagePath);
  await db.delete(mediaAssets).where(eq(mediaAssets.id, assetId));
  await db
    .update(items)
    .set({ updatedAt: new Date().toISOString() })
    .where(eq(items.id, itemId));

  return c.json({ ok: true });
});

mediaRoutes.get("/:id/media/:assetId", async (c) => {
  const itemId = Number(c.req.param("id"));
  const assetId = Number(c.req.param("assetId"));
  const [asset] = await db
    .select()
    .from(mediaAssets)
    .where(eq(mediaAssets.id, assetId));

  if (!asset || asset.itemId !== itemId) {
    return c.json({ error: "Медіа не знайдено" }, 404);
  }

  const fullPath = resolveFromData(asset.storagePath);
  if (!fileExists(fullPath)) {
    return c.json({ error: "Файл не знайдено на диску" }, 404);
  }

  const data = readFileSync(fullPath);
  return new Response(new Uint8Array(data), {
    headers: {
      "Content-Type": asset.mimeType || "application/octet-stream",
      "Content-Length": String(data.length),
      "Content-Disposition": contentDisposition(asset.originalFilename, "inline"),
    },
  });
});

mediaRoutes.get("/:id/scraped-media/:slot", async (c) => {
  const itemId = Number(c.req.param("id"));
  const slot = c.req.param("slot");
  if (!Number.isInteger(itemId) || itemId <= 0 || !isScrapedMediaSlot(slot)) {
    return c.json({ error: "Невірний параметр медіа" }, 400);
  }

  const file = readScrapedMediaFile(itemId, slot);
  if (!file) {
    return c.json({ error: "Зображення не знайдено" }, 404);
  }

  return new Response(new Uint8Array(file.data), {
    headers: {
      "Content-Type": file.contentType,
      "Content-Length": String(file.data.length),
      "Cache-Control": "public, max-age=31536000, immutable",
      "Content-Disposition": contentDisposition(file.filename, "inline"),
    },
  });
});
