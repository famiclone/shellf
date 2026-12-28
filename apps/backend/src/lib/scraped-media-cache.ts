import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, unlinkSync, writeFileSync } from "node:fs";
import { extname, join } from "node:path";
import type { ScrapedMedia } from "@shellf/shared";
import { paths } from "./storage";

export const SCRAPED_MEDIA_SLOTS = [
  "cover",
  "box2d",
  "support2d",
  "marquee",
  "screenshot",
  "titlescreen",
] as const;

export type ScrapedMediaSlot = (typeof SCRAPED_MEDIA_SLOTS)[number];

const CONTENT_TYPE_TO_EXT: Record<string, string> = {
  "image/png": ".png",
  "image/jpeg": ".jpg",
  "image/jpg": ".jpg",
  "image/webp": ".webp",
  "image/gif": ".gif",
  "image/avif": ".avif",
  "image/svg+xml": ".svg",
};

const EXT_TO_CONTENT_TYPE: Record<string, string> = {
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".gif": "image/gif",
  ".avif": "image/avif",
  ".svg": "image/svg+xml",
};

export function isScrapedMediaSlot(value: string): value is ScrapedMediaSlot {
  return (SCRAPED_MEDIA_SLOTS as readonly string[]).includes(value);
}

export function isRemoteHttpUrl(url?: string | null): url is string {
  if (!url) return false;
  return /^https?:\/\//i.test(url.trim());
}

export function itemScrapedCoversDir(itemId: number): string {
  return join(paths.scrapedCovers, String(itemId));
}

export function localScrapedMediaUrl(
  itemId: number,
  slot: ScrapedMediaSlot,
  version?: number,
): string {
  const base = `/api/items/${itemId}/scraped-media/${slot}`;
  return version ? `${base}?v=${version}` : base;
}

function guessExtension(contentType: string | null, url: string): string {
  const mime = (contentType ?? "").split(";")[0]?.trim().toLowerCase() ?? "";
  if (CONTENT_TYPE_TO_EXT[mime]) return CONTENT_TYPE_TO_EXT[mime]!;

  try {
    const ext = extname(new URL(url).pathname).toLowerCase();
    if (EXT_TO_CONTENT_TYPE[ext]) return ext === ".jpeg" ? ".jpg" : ext;
  } catch {
    // ignore invalid URL
  }
  return ".png";
}

function removeExistingSlotFiles(dir: string, slot: ScrapedMediaSlot) {
  if (!existsSync(dir)) return;
  for (const name of readdirSync(dir)) {
    if (name.startsWith(`${slot}.`)) {
      try {
        unlinkSync(join(dir, name));
      } catch {
        // ignore
      }
    }
  }
}

export function readScrapedMediaFile(
  itemId: number,
  slot: ScrapedMediaSlot,
): { data: Buffer; contentType: string; filename: string } | null {
  const dir = itemScrapedCoversDir(itemId);
  if (!existsSync(dir)) return null;
  const match = readdirSync(dir).find((name) => name.startsWith(`${slot}.`));
  if (!match) return null;

  const fullPath = join(dir, match);
  const ext = extname(match).toLowerCase();
  const contentType = EXT_TO_CONTENT_TYPE[ext] ?? "application/octet-stream";
  const data = readFileSync(fullPath);
  return { data, contentType, filename: match };
}

export function deleteScrapedCoversDir(itemId: number) {
  const dir = itemScrapedCoversDir(itemId);
  try {
    if (existsSync(dir)) rmSync(dir, { recursive: true, force: true });
  } catch {
    // ignore
  }
}

export async function downloadScrapedImageToLocal(
  itemId: number,
  slot: ScrapedMediaSlot,
  url: string,
): Promise<string> {
  if (!isRemoteHttpUrl(url)) return url;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 15_000);
  try {
    const res = await fetch(url, {
      signal: controller.signal,
      headers: {
        "User-Agent": "Shellf/1.0 (https://github.com/famiclone/shellf)",
        Accept: "image/*,*/*;q=0.8",
      },
    });
    if (!res.ok) {
      console.warn(
        `[scraped-media] Failed to download ${slot} for item #${itemId}: HTTP ${res.status}`,
      );
      return url;
    }
    const contentType = res.headers.get("content-type");
    if (contentType && !contentType.toLowerCase().startsWith("image/")) {
      console.warn(
        `[scraped-media] Non-image content-type (${contentType}) for item #${itemId} ${slot}`,
      );
      return url;
    }

    const buf = Buffer.from(await res.arrayBuffer());
    if (buf.length === 0) return url;

    const ext = guessExtension(contentType, url);
    const dir = itemScrapedCoversDir(itemId);
    mkdirSync(dir, { recursive: true });
    removeExistingSlotFiles(dir, slot);
    writeFileSync(join(dir, `${slot}${ext}`), buf);
    return localScrapedMediaUrl(itemId, slot, Math.floor(Date.now() / 1000));
  } catch (err) {
    console.warn(
      `[scraped-media] Download error for item #${itemId} ${slot}:`,
      err instanceof Error ? err.message : err,
    );
    return url;
  } finally {
    clearTimeout(timer);
  }
}

export async function localizeScrapedMedia(
  itemId: number,
  input: {
    coverUrl?: string | null;
    media?: ScrapedMedia | null;
  },
): Promise<{ coverUrl: string | null; media: ScrapedMedia | null }> {
  const srcMedia = input.media ?? null;
  const slots: Array<[ScrapedMediaSlot, keyof ScrapedMedia]> = [
    ["box2d", "box2dUrl"],
    ["support2d", "support2dUrl"],
    ["marquee", "marqueeUrl"],
    ["screenshot", "screenshotUrl"],
    ["titlescreen", "titleScreenUrl"],
  ];

  // Track already-downloaded remote URLs so coverUrl pointing to box2d/support2d reuses it.
  const localizedByRemoteUrl = new Map<string, string>();
  const nextMedia: ScrapedMedia | null = srcMedia ? { ...srcMedia } : null;

  await Promise.all(
    slots.map(async ([slot, key]) => {
      const rawUrl = srcMedia?.[key];
      if (!rawUrl || !nextMedia) return;
      if (!isRemoteHttpUrl(rawUrl)) return;
      const localUrl = await downloadScrapedImageToLocal(itemId, slot, rawUrl);
      nextMedia[key] = localUrl;
      if (!isRemoteHttpUrl(localUrl)) {
        localizedByRemoteUrl.set(rawUrl, localUrl);
      }
    }),
  );

  let nextCoverUrl = input.coverUrl ?? null;
  if (nextCoverUrl && isRemoteHttpUrl(nextCoverUrl)) {
    const reused = localizedByRemoteUrl.get(nextCoverUrl);
    if (reused) {
      nextCoverUrl = reused;
    } else {
      nextCoverUrl = await downloadScrapedImageToLocal(
        itemId,
        "cover",
        nextCoverUrl,
      );
    }
  }

  return { coverUrl: nextCoverUrl, media: nextMedia };
}
