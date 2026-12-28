import { catalogIdSerialVariants } from "@shellf/shared";

export interface SuperFamicomGameResult {
  title: string;
  japaneseName: string | null;
  publisher: string | null;
  releaseDate: string | null;
  description: string | null;
  genres: string[];
  screenshotUrl: string | null;
  serial: string | null;
  sourceUrl: string;
}

const BASE_URL = "https://superfamicom.org";
const USER_AGENT = "Shellf/1.0 (self-hosted retro catalog)";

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
    .replace(/\s+([.,!?;:])/g, "$1")
    .trim();
}

export function isSuperFamicomCode(code: string): boolean {
  return /^(?:SHVC|SNS|SNSP)-/i.test(code.trim());
}

export function parseSuperFamicomSearchLinks(html: string): string[] {
  const matches = html.match(/href="(\/info\/[^"#?]+)"/gi) ?? [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const m of matches) {
    const path = m.replace(/^href="/i, "").replace(/"$/, "");
    if (seen.has(path)) continue;
    seen.add(path);
    out.push(path);
  }
  return out;
}

export function parseSuperFamicomGameHtml(
  html: string,
  sourceUrl: string,
): SuperFamicomGameResult | null {
  const titleMatch = html.match(/<h1>([\s\S]*?)<\/h1>/i);
  const title = titleMatch?.[1] ? stripTags(titleMatch[1]) : "";
  if (!title) return null;

  const jpMatch = html.match(/<h3\s+class="original">([\s\S]*?)<\/h3>/i);
  const japaneseName = jpMatch?.[1] ? stripTags(jpMatch[1]) || null : null;

  const prodMatch = html.match(/<h3\s+class="producer">([\s\S]*?)<\/h3>/i);
  let publisher: string | null = null;
  if (prodMatch?.[1]) {
    const rawProd = stripTags(prodMatch[1]);
    const parts = rawProd.split("/").map((p) => p.trim()).filter(Boolean);
    publisher = parts.length > 1 ? parts[parts.length - 1]! : (parts[0] ?? null);
  }

  const serialMatch = html.match(/<h3\s+class="serial">([\s\S]*?)<\/h3>/i);
  const serial = serialMatch?.[1] ? stripTags(serialMatch[1]) || null : null;

  const dateMatches = [...html.matchAll(/<h4\s+class="date">([\s\S]*?)<\/h4>/gi)];
  const releaseDate = dateMatches[0]?.[1] ? stripTags(dateMatches[0][1]) || null : null;
  const rawGenre = dateMatches[1]?.[1] ? stripTags(dateMatches[1][1]) : "";
  const genres = rawGenre
    ? rawGenre.split(/\s*\/\s*/).map((g) => g.trim()).filter(Boolean)
    : [];

  const descMatch = html.match(/<p\s+class="description">([\s\S]*?)<\/p>/i);
  const description = descMatch?.[1] ? stripTags(descMatch[1]) || null : null;

  const ogImgMatch = html.match(
    /<meta[^>]+property="og:image"[^>]+content="([^"]+)"/i,
  );
  const screenshotUrl = ogImgMatch?.[1]?.trim() || null;

  return {
    title,
    japaneseName,
    publisher,
    releaseDate,
    description,
    genres,
    screenshotUrl,
    serial,
    sourceUrl,
  };
}

export async function lookupSuperFamicomByCode(
  code: string,
): Promise<SuperFamicomGameResult | null> {
  const variants = catalogIdSerialVariants(code).sort(
    (a, b) => a.length - b.length,
  );
  if (variants.length === 0) return null;

  for (const variant of variants) {
    const searchUrl = `${BASE_URL}/search/${encodeURIComponent(variant)}/`;
    const searchRes = await fetch(searchUrl, {
      headers: { "User-Agent": USER_AGENT },
    }).catch(() => null);
    if (!searchRes?.ok) continue;

    const searchHtml = await searchRes.text();
    const paths = parseSuperFamicomSearchLinks(searchHtml);
    if (paths.length === 0) continue;

    const candidateUrl = `${BASE_URL}${paths[0]!}`;
    const pageRes = await fetch(candidateUrl, {
      headers: { "User-Agent": USER_AGENT },
    }).catch(() => null);
    if (!pageRes?.ok) continue;

    const pageHtml = await pageRes.text();
    const parsed = parseSuperFamicomGameHtml(pageHtml, candidateUrl);
    if (!parsed) continue;

    // Verify serial matches the searched variant to avoid false positives
    const normVariant = variant.replace(/[\s-]+/g, "").toUpperCase();
    const normSerial = (parsed.serial ?? "").replace(/[\s-]+/g, "").toUpperCase();
    if (normSerial && !normSerial.includes(normVariant)) continue;

    return parsed;
  }

  return null;
}
