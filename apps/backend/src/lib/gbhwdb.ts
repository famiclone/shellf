import type { Region } from "@shellf/shared";
import { catalogIdSerialVariants } from "@shellf/shared";

export type GbPlatformSlug = "gb" | "gbc" | "gba";

export interface GbHwDbGameResult {
  title: string;
  romId: string;
  releases: string[];
  year: string | null;
  cartridgeUrl: string | null;
  platformSlug: GbPlatformSlug;
  region: Region | null;
  sourceUrl: string;
}

const BASE_URL = "https://gbhwdb.gekkio.fi";
const INDEX_TTL_MS = 24 * 60 * 60 * 1000;
const USER_AGENT = "Shellf/1.0 (self-hosted retro catalog)";

const indexCache = new Map<
  GbPlatformSlug,
  { rows: GbHwDbGameResult[]; expiresAt: number }
>();

function decodeHtmlEntities(raw: string): string {
  return raw
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#0?39;/g, "'")
    .replace(/&nbsp;/g, " ");
}

function stripTags(raw: string): string {
  return decodeHtmlEntities(raw.replace(/<[^>]+>/g, " "))
    .replace(/\s+/g, " ")
    .trim();
}

export function isGbHwDbCode(code: string): boolean {
  return /^(?:DMG|CGB|AGB)-/i.test(code.trim());
}

export function detectGbPlatformSlug(code: string): GbPlatformSlug {
  const upper = code.trim().toUpperCase();
  if (upper.startsWith("CGB-")) return "gbc";
  if (upper.startsWith("AGB-")) return "gba";
  return "gb";
}

function inferRegionFromTitle(title: string): Region | null {
  if (/\(Japan\b/i.test(title)) return "NTSC-J";
  if (/\(USA\b/i.test(title)) return "NTSC-U";
  if (/\(Europe\b|\(Germany\b|\(France\b|\(Spain\b|\(Italy\b/i.test(title)) {
    return "PAL";
  }
  return null;
}

export function cleanGbHwDbTitle(rawTitle: string): string {
  return rawTitle
    .replace(/\s*\((?:Rev\s*\d+|SGB Enhanced|Beta|Proto|En|Fr|De|Es|It|Nl|Sv|No|Da|Fi|Pt|Ja|,|\s)+\)\s*/gi, " ")
    .replace(/\s*\((?:Japan|USA|Europe|World|USA,\s*Europe|Germany|France|Spain|Italy|Korea|China|Australia)\)\s*/gi, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export function parseGbHwDbCatalogHtml(
  html: string,
  platformSlug: GbPlatformSlug,
): GbHwDbGameResult[] {
  const rows: GbHwDbGameResult[] = [];
  const rowRe = /<tr\s+class="submission-list-item[^"]*">([\s\S]*?)<\/tr>/gi;
  let m: RegExpExecArray | null;

  while ((m = rowRe.exec(html)) !== null) {
    const rowHtml = m[1]!;
    const tds = [...rowHtml.matchAll(/<td[^>]*>([\s\S]*?)<\/td>/gi)].map(
      (d) => d[1]!,
    );
    if (tds.length < 4) continue;

    const rawTitle = stripTags(tds[0]!);
    const romId = stripTags(tds[1]!);
    if (!rawTitle || !romId) continue;

    const yearMatch = stripTags(tds[2]!).match(/\b(19\d{2}|20\d{2})\b/);
    const year = yearMatch?.[1] ?? null;

    const releases = [...tds[3]!.matchAll(/<span>([\s\S]*?)<\/span>/gi)]
      .map((r) => stripTags(r[1]!).trim())
      .filter(Boolean);

    const thumbMatch = tds[0]!.match(
      /src="(\/static\/[^"]+_thumbnail_80\.jpg(?:\?[^"]*)?)"/i,
    );
    const cartridgeUrl = thumbMatch?.[1]
      ? `${BASE_URL}${thumbMatch[1].replace("_thumbnail_80.jpg", "_01_front.jpg")}`
      : null;

    const linkMatch = tds[1]!.match(/href="(\/cartridges\/[^"]+)"/i);
    const sourceUrl = linkMatch?.[1]
      ? `${BASE_URL}${linkMatch[1]}`
      : `${BASE_URL}/cartridges/${platformSlug}.html`;

    rows.push({
      title: rawTitle,
      romId,
      releases,
      year,
      cartridgeUrl,
      platformSlug,
      region: inferRegionFromTitle(rawTitle),
      sourceUrl,
    });
  }

  return rows;
}

function normalizeCodeKey(code: string): string {
  return code.trim().toUpperCase().replace(/[\s-]+/g, "");
}

export function findBestGbHwDbMatch(
  rows: GbHwDbGameResult[],
  code: string,
): GbHwDbGameResult | null {
  const variants = catalogIdSerialVariants(code).map(normalizeCodeKey);
  if (variants.length === 0) return null;

  const matches = rows.filter((row) => {
    const romKey = normalizeCodeKey(row.romId);
    const romBase = romKey.replace(/0$|1$|2$/, "");
    const releaseKeys = row.releases.map(normalizeCodeKey);

    return variants.some(
      (v) =>
        romKey === v ||
        romBase === v ||
        releaseKeys.includes(v) ||
        releaseKeys.some((rk) => rk.replace(/\d+$/, "") === v),
    );
  });

  if (matches.length === 0) return null;

  // Prefer rows with a real cartridge photo, then rows with a year
  matches.sort((a, b) => {
    const scoreA = (a.cartridgeUrl ? 10 : 0) + (a.year ? 2 : 0);
    const scoreB = (b.cartridgeUrl ? 10 : 0) + (b.year ? 2 : 0);
    return scoreB - scoreA;
  });

  return matches[0] ?? null;
}

async function fetchPlatformRows(
  platformSlug: GbPlatformSlug,
): Promise<GbHwDbGameResult[]> {
  const cached = indexCache.get(platformSlug);
  if (cached && cached.expiresAt > Date.now()) {
    return cached.rows;
  }

  const res = await fetch(`${BASE_URL}/cartridges/${platformSlug}.html`, {
    headers: { "User-Agent": USER_AGENT },
  });
  if (!res.ok) return cached?.rows ?? [];

  const html = await res.text();
  const rows = parseGbHwDbCatalogHtml(html, platformSlug);
  if (rows.length > 0) {
    indexCache.set(platformSlug, {
      rows,
      expiresAt: Date.now() + INDEX_TTL_MS,
    });
  }
  return rows;
}

export async function lookupGbHwDbByCode(
  code: string,
  platformSlugHint?: GbPlatformSlug | null,
): Promise<GbHwDbGameResult | null> {
  const slug = platformSlugHint ?? detectGbPlatformSlug(code);
  const rows = await fetchPlatformRows(slug);
  const match = findBestGbHwDbMatch(rows, code);
  if (!match) return null;
  return {
    ...match,
    title: cleanGbHwDbTitle(match.title) || match.title,
  };
}
