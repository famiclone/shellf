import type { Region } from "@shellf/shared";
import { catalogIdSerialVariants } from "@shellf/shared";

export type PlayStationPlatformSlug = "psx" | "ps2";

export interface PlayStationGameResult {
  title: string;
  serial: string;
  developer: string | null;
  publisher: string | null;
  genres: string[];
  region: Region | null;
  releaseDate: string | null;
  platformSlug: PlayStationPlatformSlug;
}

interface RawGameDbEntry {
  serial?: string;
  title?: string;
  developer?: string | string[];
  publisher?: string | string[];
  genre?: string | string[];
  region?: string;
  release_date?: string;
}

const DATA_URLS: Record<PlayStationPlatformSlug, string> = {
  psx: "https://github.com/niemasd/GameDB-PSX/releases/latest/download/PSX.data.json",
  ps2: "https://github.com/niemasd/GameDB-PS2/releases/latest/download/PS2.data.json",
};

const CACHE_TTL_MS = 24 * 60 * 60 * 1000;
const USER_AGENT = "Shellf/1.0 (self-hosted retro catalog)";

const dbCache = new Map<
  PlayStationPlatformSlug,
  { byKey: Map<string, PlayStationGameResult>; expiresAt: number }
>();

export function isPlayStationCode(code: string): boolean {
  return /^(?:SLPS|SCPS|SLPM|SCPM|PAPX|SLUS|SCUS|SLES|SCES|SLKA|SCAJ|PCPX|PBPX|ESPM|ALCH|TCPS|SIPS)-?\d/i.test(
    code.trim(),
  );
}

function normalizeSerialKey(raw: string): string {
  return raw.trim().toUpperCase().replace(/[\s._-]+/g, "");
}

function toStringOrJoined(value?: string | string[]): string | null {
  if (!value) return null;
  if (Array.isArray(value)) {
    const joined = value.map((v) => v.trim()).filter(Boolean).join(", ");
    return joined || null;
  }
  return value.trim() || null;
}

function normalizeGenres(value?: string | string[]): string[] {
  if (!value) return [];
  const raw = Array.isArray(value) ? value : value.split(/[,/]/);
  return raw
    .map((g) => g.trim().replace(/\.+$/, "").trim())
    .filter(Boolean);
}

function normalizeRegion(raw?: string): Region | null {
  if (!raw) return null;
  const upper = raw.trim().toUpperCase();
  if (upper.includes("NTSC-J") || upper === "JAPAN") return "NTSC-J";
  if (upper.includes("NTSC-U") || upper === "USA") return "NTSC-U";
  if (upper.includes("PAL") || upper === "EUROPE") return "PAL";
  return null;
}

export function parsePlayStationGameDbEntry(
  raw: RawGameDbEntry,
  fallbackSerial: string,
  platformSlug: PlayStationPlatformSlug,
): PlayStationGameResult | null {
  const title = raw.title?.trim();
  const serial = (raw.serial ?? fallbackSerial).trim().toUpperCase();
  if (!title || !serial) return null;

  return {
    title,
    serial,
    developer: toStringOrJoined(raw.developer),
    publisher: toStringOrJoined(raw.publisher),
    genres: normalizeGenres(raw.genre),
    region: normalizeRegion(raw.region),
    releaseDate: raw.release_date?.trim() || null,
    platformSlug,
  };
}

export function indexPlayStationGameDb(
  data: Record<string, RawGameDbEntry>,
  platformSlug: PlayStationPlatformSlug,
): Map<string, PlayStationGameResult> {
  const byKey = new Map<string, PlayStationGameResult>();
  for (const [key, entry] of Object.entries(data)) {
    const parsed = parsePlayStationGameDbEntry(entry, key, platformSlug);
    if (!parsed) continue;
    const norm = normalizeSerialKey(parsed.serial);
    if (norm && !byKey.has(norm)) {
      byKey.set(norm, parsed);
    }
  }
  return byKey;
}

async function fetchPlatformIndex(
  platformSlug: PlayStationPlatformSlug,
): Promise<Map<string, PlayStationGameResult>> {
  const cached = dbCache.get(platformSlug);
  if (cached && cached.expiresAt > Date.now()) {
    return cached.byKey;
  }

  const res = await fetch(DATA_URLS[platformSlug], {
    headers: { "User-Agent": USER_AGENT },
  });
  if (!res.ok) return cached?.byKey ?? new Map();

  const json = (await res.json()) as Record<string, RawGameDbEntry>;
  const byKey = indexPlayStationGameDb(json, platformSlug);
  if (byKey.size > 0) {
    dbCache.set(platformSlug, {
      byKey,
      expiresAt: Date.now() + CACHE_TTL_MS,
    });
  }
  return byKey;
}

export async function lookupPlayStationByCode(
  code: string,
  platformHint?: string | null,
): Promise<PlayStationGameResult | null> {
  const variants = catalogIdSerialVariants(code).map(normalizeSerialKey);
  if (variants.length === 0) return null;

  const hint = platformHint?.trim().toLowerCase() ?? "";
  const order: PlayStationPlatformSlug[] =
    hint === "ps2" || hint === "playstation-2"
      ? ["ps2"]
      : hint === "psx" || hint === "ps1" || hint === "playstation"
        ? ["psx"]
        : ["psx", "ps2"];

  for (const slug of order) {
    const index = await fetchPlatformIndex(slug);
    for (const v of variants) {
      const hit = index.get(v);
      if (hit) return hit;
    }
  }

  return null;
}
