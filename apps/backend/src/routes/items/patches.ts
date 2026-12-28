import { readFileSync, writeFileSync } from "node:fs";
import { basename, extname } from "node:path";
import { eq } from "drizzle-orm";
import { Hono } from "hono";
import { PATCH_FORMATS } from "@shellf/shared";
import { db } from "../../db";
import { patches } from "../../db/schema";
import { applyPatch, detectPatchFormat } from "../../lib/patcher";
import {
  deletePatchCache,
  deleteStoredFile,
  ensureParentDir,
  fileExists,
  patchedCachePath,
  patchPath,
  relativeToData,
  resolveStoragePath,
} from "../../lib/storage";
import { getItemOr404, itemHasFeature, patchedRomFilename } from "./helpers";

export async function getRomBuffer(
  itemId: number,
  patchId?: number,
): Promise<{ buffer: Buffer; filename: string; mimeType: string }> {
  const item = await getItemOr404(itemId);
  if (!item?.romFile) {
    throw new Error("ROM_NOT_FOUND");
  }

  const romFullPath = resolveStoragePath(item.romFile.storagePath);
  const romBuffer = readFileSync(romFullPath);
  const ext = extname(item.romFile.originalFilename) || ".bin";

  if (!patchId) {
    return {
      buffer: romBuffer,
      filename: item.romFile.originalFilename,
      mimeType: "application/octet-stream",
    };
  }

  const [patch] = await db
    .select()
    .from(patches)
    .where(eq(patches.id, patchId));
  if (!patch || patch.itemId !== itemId) {
    throw new Error("PATCH_NOT_FOUND");
  }

  const patchedFilename = patchedRomFilename(item.romFile.originalFilename, patch.name);

  const cachePath = patchedCachePath(itemId, patchId, ext);
  if (fileExists(cachePath)) {
    return {
      buffer: readFileSync(cachePath),
      filename: patchedFilename,
      mimeType: "application/octet-stream",
    };
  }

  const patchBuffer = readFileSync(resolveStoragePath(patch.storagePath));
  const patched = applyPatch(
    romBuffer,
    patchBuffer,
    patch.format as (typeof PATCH_FORMATS)[number],
  );
  ensureParentDir(cachePath);
  writeFileSync(cachePath, patched);

  return {
    buffer: patched,
    filename: patchedFilename,
    mimeType: "application/octet-stream",
  };
}

export const patchRoutes = new Hono();

patchRoutes.get("/:id/patches", async (c) => {
  const id = Number(c.req.param("id"));
  const list = await db.select().from(patches).where(eq(patches.itemId, id));
  return c.json(list);
});

patchRoutes.post("/:id/patches", async (c) => {
  const id = Number(c.req.param("id"));
  const item = await getItemOr404(id);
  if (!item) return c.json({ error: "Айтем не знайдено" }, 404);
  if (!itemHasFeature(item, "patches")) {
    return c.json({ error: "Патчі не підтримуються для цього kind" }, 400);
  }

  const formData = await c.req.formData();
  const file = formData.get("file");
  const name = (formData.get("name") as string) || undefined;
  if (!(file instanceof File)) {
    return c.json({ error: "Файл патчу обов'язковий" }, 400);
  }

  const format = detectPatchFormat(file.name);
  if (!format) {
    return c.json({ error: "Підтримуються лише IPS та BPS патчі" }, 400);
  }

  const buffer = Buffer.from(await file.arrayBuffer());
  const filename = file.name;
  const dest = patchPath(id, filename);
  ensureParentDir(dest);
  writeFileSync(dest, buffer);

  const [created] = await db
    .insert(patches)
    .values({
      itemId: id,
      name: name || basename(filename, extname(filename)),
      format,
      storagePath: relativeToData(dest),
      originalFilename: filename,
    })
    .returning();

  return c.json(created, 201);
});

patchRoutes.delete("/:id/patches/:patchId", async (c) => {
  const itemId = Number(c.req.param("id"));
  const patchId = Number(c.req.param("patchId"));
  const [deleted] = await db
    .delete(patches)
    .where(eq(patches.id, patchId))
    .returning();
  if (!deleted || deleted.itemId !== itemId) {
    return c.json({ error: "Патч не знайдено" }, 404);
  }

  deleteStoredFile(deleted.storagePath);
  deletePatchCache(itemId, patchId);

  return c.json({ ok: true });
});
