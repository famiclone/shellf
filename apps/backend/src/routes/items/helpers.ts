import { basename, extname } from "node:path";
import { eq } from "drizzle-orm";
import { kindHasFeature, type KindFeatures } from "@shellf/shared";
import { db } from "../../db";
import { items } from "../../db/schema";
import { shapeItemWithTags } from "../../lib/tags";

export function sanitizeFilenamePart(name: string): string {
  return name.replace(/[\\/:*?"<>|]/g, "_").trim();
}

/** ASCII-safe Content-Disposition; keeps original name via filename*=UTF-8''. */
export function contentDisposition(
  filename: string,
  type: "inline" | "attachment" = "inline",
): string {
  const ascii =
    filename
      .normalize("NFKD")
      .replace(/[^\x20-\x7E]/g, "_")
      .replace(/["\\]/g, "_")
      .trim() || "file";
  return `${type}; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(filename)}`;
}

export function patchedRomFilename(originalFilename: string, patchName: string): string {
  const ext = extname(originalFilename) || ".bin";
  const base = basename(originalFilename, ext);
  const safeBase = sanitizeFilenamePart(base) || "ROM";
  const safePatch = sanitizeFilenamePart(patchName) || "patch";
  return `${safeBase}_(${safePatch})${ext}`;
}

export function safeStorageFilename(filename: string, fallbackExt: string): string {
  const ext = extname(filename) || fallbackExt;
  const base = basename(filename, extname(filename));
  const safeBase =
    sanitizeFilenamePart(base)
      .normalize("NFKD")
      .replace(/[^\x20-\x7E]/g, "_")
      .trim() || "file";
  return `${safeBase}${ext.toLowerCase()}`;
}

export const itemInclude = {
  kind: true as const,
  group: true as const,
  romFile: true as const,
  mediaAssets: true as const,
  patches: true as const,
  saves: true as const,
  scrapedMetadata: true as const,
  itemTags: {
    with: {
      tag: true as const,
    },
  },
};

export async function getItemOr404(id: number) {
  const item = await db.query.items.findFirst({
    where: eq(items.id, id),
    with: itemInclude,
  });
  return item ? shapeItemWithTags(item) : undefined;
}

export type ItemWithRelations = NonNullable<Awaited<ReturnType<typeof getItemOr404>>>;

export function itemHasFeature(
  item: { kind?: { features?: KindFeatures | null } | null },
  feature: keyof KindFeatures,
) {
  return kindHasFeature(item.kind?.features, feature);
}
