import type { Region } from "@shellf/shared";

export interface GameTdbResult {
  gameId: string;
  title: string;
  japaneseName: string | null;
  description: string | null;
  coverUrl: string | null;
  discUrl: string | null;
  region: Region | null;
  platformSlug: "wii";
  sourceUrl: string;
}

const SITE_URL = "https://www.gametdb.com/Wii";
const ART_URL = "https://art.gametdb.com/wii";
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
  return decodeHtmlEntities(
    raw.replace(/<br\b[^>]*>/gi, "\n").replace(/<[^>]+>/g, " "),
  )
    .replace(/[ \t]+/g, " ")
    .replace(/ *\n */g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

export function extractWiiGameId(code: string): string | null {
  const clean = code.trim().toUpperCase().replace(/[^A-Z0-9]/g, "");
  if (/^[RSGDUP][A-Z0-9]{5}$/.test(clean)) return clean;
  return null;
}

export function isWiiCode(code: string): boolean {
  const upper = code.trim().toUpperCase();
  if (/^RVL-/.test(upper)) return true;
  return /^[R][A-Z0-9]{3}[A-Z0-9]{2}$/.test(upper);
}

export function inferWiiRegionFromId(gameId: string): Region | null {
  const regionChar = gameId.trim().toUpperCase()[3];
  if (regionChar === "J") return "NTSC-J";
  if (regionChar === "E") return "NTSC-U";
  if (
    regionChar === "P" ||
    regionChar === "D" ||
    regionChar === "F" ||
    regionChar === "S" ||
    regionChar === "I" ||
    regionChar === "X" ||
    regionChar === "Y"
  ) {
    return "PAL";
  }
  return null;
}

function artLocalesForRegion(region: Region | null): string[] {
  if (region === "NTSC-J") return ["JA", "EN", "US"];
  if (region === "PAL") return ["EN", "FR", "DE", "ES", "IT"];
  return ["US", "EN"];
}

function extractTableValue(html: string, label: string): string | null {
  const escaped = label.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const re = new RegExp(
    `<tr><td[^>]*>\\s*${escaped}\\s*<\\/td><td[^>]*>([\\s\\S]*?)<\\/td><\\/tr>`,
    "i",
  );
  const m = html.match(re);
  if (!m?.[1]) return null;
  return stripTags(m[1]) || null;
}

export function parseGameTdbHtml(
  html: string,
  gameId: string,
): GameTdbResult | null {
  const upperId = gameId.toUpperCase();
  const h1Match = html.match(/<h1[^>]*>([\s\S]*?)<\/h1>/i);
  const h1Title = h1Match?.[1]
    ? stripTags(h1Match[1]).replace(new RegExp(`^${upperId}\\s*-\\s*`, "i"), "").trim()
    : "";
  const title = extractTableValue(html, "title (EN)") || h1Title;
  if (!title) return null;

  const japaneseName = extractTableValue(html, "title (JA)");
  const description = extractTableValue(html, "synopsis (EN)");
  const region = inferWiiRegionFromId(upperId);
  const preferredLoc = artLocalesForRegion(region)[0] ?? "EN";

  return {
    gameId: upperId,
    title,
    japaneseName: japaneseName && japaneseName !== title ? japaneseName : null,
    description,
    coverUrl: `${ART_URL}/cover/${preferredLoc}/${upperId}.png`,
    discUrl: `${ART_URL}/disc/${preferredLoc}/${upperId}.png`,
    region,
    platformSlug: "wii",
    sourceUrl: `${SITE_URL}/${upperId}`,
  };
}

async function resolveFirstExistingArt(
  kind: "cover" | "disc",
  gameId: string,
  locales: string[],
): Promise<string | null> {
  for (const loc of locales) {
    const url = `${ART_URL}/${kind}/${loc}/${gameId}.png`;
    const res = await fetch(url, {
      method: "HEAD",
      headers: { "User-Agent": USER_AGENT },
    }).catch(() => null);
    if (res?.ok) return url;
  }
  return null;
}

export async function lookupGameTdbByCode(
  code: string,
): Promise<GameTdbResult | null> {
  const gameId = extractWiiGameId(code);
  if (!gameId) return null;

  const res = await fetch(`${SITE_URL}/${encodeURIComponent(gameId)}`, {
    headers: { "User-Agent": USER_AGENT },
  }).catch(() => null);
  if (!res?.ok) return null;

  const html = await res.text();
  const parsed = parseGameTdbHtml(html, gameId);
  if (!parsed) return null;

  const locales = artLocalesForRegion(parsed.region);
  const [coverUrl, discUrl] = await Promise.all([
    resolveFirstExistingArt("cover", gameId, locales),
    resolveFirstExistingArt("disc", gameId, locales),
  ]);

  return {
    ...parsed,
    coverUrl,
    discUrl,
  };
}
