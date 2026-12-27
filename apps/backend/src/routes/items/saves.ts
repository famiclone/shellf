import { readFileSync, writeFileSync } from "node:fs";
import { basename, extname } from "node:path";
import { eq } from "drizzle-orm";
import { Hono } from "hono";
import { db } from "../../db";
import { saves } from "../../db/schema";
import {
  deleteStoredFile,
  ensureParentDir,
  fileExists,
  relativeToData,
  resolveStoragePath,
  savePath,
} from "../../lib/storage";
import {
  contentDisposition,
  getItemOr404,
  itemHasFeature,
  safeStorageFilename,
} from "./helpers";

function detectSaveFormat(filename: string): "sram" | null {
  const ext = extname(filename).toLowerCase();
  if (ext === ".srm" || ext === ".sav") return "sram";
  return null;
}

export const saveRoutes = new Hono();

saveRoutes.get("/:id/saves", async (c) => {
  const id = Number(c.req.param("id"));
  const list = await db.select().from(saves).where(eq(saves.itemId, id));
  return c.json(list);
});

saveRoutes.post("/:id/saves", async (c) => {
  const id = Number(c.req.param("id"));
  const item = await getItemOr404(id);
  if (!item) return c.json({ error: "Айтем не знайдено" }, 404);
  if (!itemHasFeature(item, "saves")) {
    return c.json({ error: "Збереження не підтримуються для цього kind" }, 400);
  }

  const formData = await c.req.formData();
  const file = formData.get("file");
  const name = (formData.get("name") as string) || undefined;
  if (!(file instanceof File)) {
    return c.json({ error: "Файл сейву обов'язковий" }, 400);
  }

  const format = detectSaveFormat(file.name);
  if (!format) {
    return c.json({ error: "Підтримуються лише SRAM сейви (.srm, .sav)" }, 400);
  }

  const buffer = Buffer.from(await file.arrayBuffer());
  if (!buffer.byteLength) {
    return c.json({ error: "Файл сейву порожній" }, 400);
  }

  const originalFilename = file.name;
  const storageFilename = safeStorageFilename(originalFilename, ".srm");
  const dest = savePath(id, storageFilename);
  ensureParentDir(dest);
  writeFileSync(dest, buffer);

  const [created] = await db
    .insert(saves)
    .values({
      itemId: id,
      name: name || basename(originalFilename, extname(originalFilename)),
      format,
      storagePath: relativeToData(dest),
      originalFilename,
      size: buffer.byteLength,
    })
    .returning();

  return c.json(created, 201);
});

saveRoutes.get("/:id/saves/:saveId", async (c) => {
  const itemId = Number(c.req.param("id"));
  const saveId = Number(c.req.param("saveId"));
  const [save] = await db.select().from(saves).where(eq(saves.id, saveId));

  if (!save || save.itemId !== itemId) {
    return c.json({ error: "Сейв не знайдено" }, 404);
  }

  const fullPath = resolveStoragePath(save.storagePath);
  if (!fileExists(fullPath)) {
    return c.json({ error: "Файл не знайдено на диску" }, 404);
  }

  const data = readFileSync(fullPath);
  return new Response(new Uint8Array(data), {
    headers: {
      "Content-Type": "application/octet-stream",
      "Content-Length": String(data.length),
      "Content-Disposition": contentDisposition(save.originalFilename, "attachment"),
    },
  });
});

saveRoutes.delete("/:id/saves/:saveId", async (c) => {
  const itemId = Number(c.req.param("id"));
  const saveId = Number(c.req.param("saveId"));
  const [deleted] = await db
    .delete(saves)
    .where(eq(saves.id, saveId))
    .returning();
  if (!deleted || deleted.itemId !== itemId) {
    return c.json({ error: "Сейв не знайдено" }, 404);
  }

  deleteStoredFile(deleted.storagePath);
  return c.json({ ok: true });
});
