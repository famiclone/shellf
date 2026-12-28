import { readFileSync, writeFileSync } from "node:fs";
import { basename, extname } from "node:path";
import { eq } from "drizzle-orm";
import { Hono } from "hono";
import { parseRomFilename } from "@shellf/shared";
import { db } from "../../db";
import { items, romFiles } from "../../db/schema";
import { computeRomHashes } from "../../lib/hashes";
import { PatchError } from "../../lib/patcher";
import {
  clearPatchedCache,
  deleteStoredFile,
  ensureParentDir,
  fileExists,
  relativeToData,
  resolveFromData,
  resolveStoragePath,
  romPath,
} from "../../lib/storage";
import { createZip, type ZipEntry } from "../../lib/zip";
import {
  contentDisposition,
  getItemOr404,
  itemHasFeature,
  sanitizeFilenamePart,
} from "./helpers";
import { getRomBuffer } from "./patches";

export const romRoutes = new Hono();

romRoutes.post("/:id/rom", async (c) => {
  const id = Number(c.req.param("id"));
  const item = await getItemOr404(id);
  if (!item) return c.json({ error: "Айтем не знайдено" }, 404);
  if (!itemHasFeature(item, "rom")) {
    return c.json({ error: "ROM не підтримується для цього kind" }, 400);
  }

  const formData = await c.req.formData();
  const file = formData.get("file");
  if (!(file instanceof File)) {
    return c.json({ error: "Файл ROM обов'язковий" }, 400);
  }

  const buffer = Buffer.from(await file.arrayBuffer());
  const hashes = computeRomHashes(buffer);
  const filename = file.name || "rom.bin";
  const dest = romPath(item.groupId, id, filename);
  ensureParentDir(dest);
  writeFileSync(dest, buffer);

  const relative = relativeToData(dest);
  const existing = item.romFile;
  if (existing?.storagePath && existing.storagePath !== relative) {
    deleteStoredFile(existing.storagePath);
  }
  clearPatchedCache(id);
  if (existing) {
    await db
      .update(romFiles)
      .set({
        storagePath: relative,
        originalFilename: filename,
        ...hashes,
      })
      .where(eq(romFiles.itemId, id));
  } else {
    await db.insert(romFiles).values({
      itemId: id,
      storagePath: relative,
      originalFilename: filename,
      ...hashes,
    });
  }

  const detectedRegion = !item.region
    ? parseRomFilename(filename).region
    : undefined;

  await db
    .update(items)
    .set({
      ...(detectedRegion ? { region: detectedRegion } : {}),
      updatedAt: new Date().toISOString(),
    })
    .where(eq(items.id, id));

  const updated = await getItemOr404(id);
  return c.json(updated);
});

romRoutes.delete("/:id/rom", async (c) => {
  const id = Number(c.req.param("id"));
  const item = await getItemOr404(id);
  if (!item?.romFile) {
    return c.json({ error: "ROM не завантажено" }, 404);
  }

  deleteStoredFile(item.romFile.storagePath);
  clearPatchedCache(id);
  await db.delete(romFiles).where(eq(romFiles.itemId, id));
  await db
    .update(items)
    .set({ updatedAt: new Date().toISOString() })
    .where(eq(items.id, id));

  return c.json({ ok: true });
});

romRoutes.get("/:id/rom", async (c) => {
  const id = Number(c.req.param("id"));
  const patchId = c.req.query("patchId")
    ? Number(c.req.query("patchId"))
    : undefined;
  const inline = c.req.query("inline") === "1";

  try {
    const { buffer, filename, mimeType } = await getRomBuffer(id, patchId);
    return new Response(new Uint8Array(buffer), {
      headers: {
        "Content-Type": mimeType,
        "Content-Length": String(buffer.length),
        "Content-Disposition": contentDisposition(
          filename,
          inline ? "inline" : "attachment",
        ),
      },
    });
  } catch (err) {
    if (err instanceof PatchError) {
      return c.json({ error: err.message }, 422);
    }
    const message = err instanceof Error ? err.message : "Помилка";
    if (message === "ROM_NOT_FOUND") {
      return c.json({ error: "ROM не завантажено" }, 404);
    }
    if (message === "PATCH_NOT_FOUND") {
      return c.json({ error: "Патч не знайдено" }, 404);
    }
    throw err;
  }
});

romRoutes.get("/:id/pack", async (c) => {
  const id = Number(c.req.param("id"));
  const item = await getItemOr404(id);
  if (!item) return c.json({ error: "Айтем не знайдено" }, 404);

  const hasAssets =
    !!item.romFile ||
    (item.mediaAssets?.length ?? 0) > 0 ||
    (item.patches?.length ?? 0) > 0 ||
    (item.saves?.length ?? 0) > 0;

  if (!hasAssets) {
    return c.json({ error: "Немає файлів для пакування" }, 404);
  }

  const root = sanitizeFilenamePart(item.title) || `game-${id}`;
  const packEntries: ZipEntry[] = [];
  const usedNames = new Set<string>();

  const add = (relPath: string, data: Buffer) => {
    let name = relPath.replace(/\\/g, "/");
    const safeParts = name.split("/").map((part) => sanitizeFilenamePart(part) || "file");
    name = safeParts.join("/");
    if (usedNames.has(name)) {
      const dir = name.includes("/") ? name.slice(0, name.lastIndexOf("/")) : "";
      const file = name.includes("/") ? name.slice(name.lastIndexOf("/") + 1) : name;
      const ext = extname(file);
      const base = basename(file, ext);
      let i = 2;
      do {
        name = dir ? `${dir}/${base}_${i}${ext}` : `${base}_${i}${ext}`;
        i++;
      } while (usedNames.has(name));
    }
    usedNames.add(name);
    packEntries.push({ name: `${root}/${name}`, data });
  };

  try {
    if (item.romFile) {
      const rom = await getRomBuffer(id);
      add(`rom/${rom.filename}`, rom.buffer);
    }

    for (const patch of item.patches ?? []) {
      const patchFile = resolveStoragePath(patch.storagePath);
      if (!fileExists(patchFile)) continue;
      add(
        `patches/${patch.originalFilename || `${patch.name}.${patch.format}`}`,
        readFileSync(patchFile),
      );

      if (item.romFile) {
        try {
          const patched = await getRomBuffer(id, patch.id);
          add(`patched/${patched.filename}`, patched.buffer);
        } catch {
          // skip failed patch apply
        }
      }
    }

    for (const save of item.saves ?? []) {
      const saveFile = resolveStoragePath(save.storagePath);
      if (!fileExists(saveFile)) continue;
      add(
        `saves/${save.originalFilename || `${save.name}.srm`}`,
        readFileSync(saveFile),
      );
    }

    for (const asset of item.mediaAssets ?? []) {
      const mediaFile = resolveFromData(asset.storagePath);
      if (!fileExists(mediaFile)) continue;
      const folder =
        asset.type === "manual"
          ? "manuals"
          : asset.type === "box" || asset.type === "photo"
            ? "art"
            : "media";
      const prefix = folder === "art" ? `${asset.type}_` : "";
      add(
        `${folder}/${prefix}${asset.originalFilename}`,
        readFileSync(mediaFile),
      );
    }

    if (packEntries.length === 0) {
      return c.json({ error: "Немає файлів для пакування" }, 404);
    }

    const zip = createZip(packEntries);
    const zipName = `${root}.zip`;

    return new Response(new Uint8Array(zip), {
      headers: {
        "Content-Type": "application/zip",
        "Content-Length": String(zip.length),
        "Content-Disposition": contentDisposition(zipName, "attachment"),
      },
    });
  } catch (err) {
    if (err instanceof PatchError) {
      return c.json({ error: err.message }, 422);
    }
    throw err;
  }
});

romRoutes.get("/:id/play", async (c) => {
  const id = Number(c.req.param("id"));
  const patchId = c.req.query("patchId");
  const saveId = c.req.query("saveId");
  const item = await getItemOr404(id);
  if (!item) return c.json({ error: "Айтем не знайдено" }, 404);
  if (!itemHasFeature(item, "emulator")) {
    return c.json({ error: "Емулятор не підтримується для цього kind" }, 400);
  }
  if (!item.group?.emulatorCore) {
    return c.json({ error: "Емулятор для цієї групи недоступний" }, 400);
  }

  const romQs = new URLSearchParams();
  if (patchId) romQs.set("patchId", patchId);
  const qs = romQs.toString();

  return c.json({
    romUrl: `/api/items/${id}/rom${qs ? `?${qs}` : ""}`,
    saveUrl: saveId ? `/api/items/${id}/saves/${saveId}` : null,
    core: item.group.emulatorCore,
    title: item.title,
  });
});
