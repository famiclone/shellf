import type { GameCondition, Locale, Region, ScrapedMedia } from "@shellf/shared";
import {
  LEGACY_REGION_MAP,
  catalogIdSerialVariants,
  cleanRomSearchTitle,
  parseRomFilename,
} from "@shellf/shared";

const BASE_URL = "https://api.screenscraper.fr/api2";

/**
 * Strict ScreenScraper regional priority chains per Shellf catalog region.
 */
export const REGION_PRIORITY_CHAIN: Record<Region, readonly string[]> = {
  "NTSC-J": ["jp", "asi", "wor", "us", "eu", "ss"],
  "NTSC-U": ["us", "wor", "eu", "jp", "ss"],
  PAL: ["eu", "uk", "de", "fr", "wor", "us", "jp", "ss"],
  OTHER: ["wor", "us", "eu", "jp", "ss"],
};

/** Aliases → ScreenScraper short codes. */
const SS_REGION_ALIASES: Record<string, string> = {
  jap: "jp",
  jpn: "jp",
  japan: "jp",
  asia: "asi",
  usa: "us",
  america: "us",
  ame: "us",
  world: "wor",
  eur: "eu",
  europe: "eu",
  gbr: "uk",
  ger: "de",
  fra: "fr",
  spain: "sp",
  esp: "sp",
};

/** Reference media type definitions (decoupled from physical copy condition). */
const BOX_2D_TYPES = ["box-2D"] as const;
const COVER_FALLBACK_TYPES = ["box-3D", "box-2D-side", "support-2D"] as const;
const SUPPORT_2D_TYPES = ["support-2D", "support-2D-photo", "support", "cart"] as const;
const MARQUEE_TYPES = ["screenmarquee", "wheel", "wheel-hd"] as const;
const SCREENSHOT_TYPES = ["ss"] as const;
const TITLESCREEN_TYPES = ["sstitle"] as const;

interface ScreenScraperConfig {
  devId: string;
  devPassword: string;
  softname: string;
  ssId: string;
  ssPassword: string;
  locale: Locale;
}

async function getConfig(): Promise<ScreenScraperConfig | null> {
  const { getAppSettingsData } = await import("./settings");
  const settings = await getAppSettingsData();
  const fromDb = settings.screenscraper;
  const devId = fromDb.devId || process.env.SCREENSCRAPER_DEV_ID || "";
  const devPassword =
    fromDb.devPassword || process.env.SCREENSCRAPER_DEV_PASSWORD || "";
  const softname =
    fromDb.softname ||
    process.env.SCREENSCRAPER_SOFTNAME ||
    "shellf";
  const ssId = fromDb.ssId || process.env.SCREENSCRAPER_USER || "";
  const ssPassword = fromDb.ssPassword || process.env.SCREENSCRAPER_PASSWORD || "";

  if (!devId || !devPassword) return null;
  return {
    devId,
    devPassword,
    softname,
    ssId,
    ssPassword,
    locale: settings.locale ?? "en",
  };
}

export interface ScreenScraperResult {
  externalId: string;
  title: string | null;
  altTitle?: string | null;
  description: string | null;
  coverUrl: string | null;
  genres: string[];
  developer: string | null;
  publisher: string | null;
  releaseDate: string | null;
  year: number | null;
  players: string | null;
  rating: number | null;
  media: ScrapedMedia;
  detectedRegion: Region | null;
  rawPayload: Record<string, unknown>;
}

export type SsMedia = {
  type?: string;
  url?: string;
  region?: string;
  parent?: string;
};

export type SsName = {
  region?: string;
  langue?: string;
  text?: string;
};

type SsDatedText = {
  region?: string;
  text?: string;
};

const REGIONS_SET = new Set<string>(["NTSC-J", "NTSC-U", "PAL", "OTHER"]);

export function normalizeCatalogRegion(region?: Region | string | null): Region {
  if (!region) return "OTHER";
  if (LEGACY_REGION_MAP[region]) return LEGACY_REGION_MAP[region]!;
  if (REGIONS_SET.has(region)) return region as Region;
  return "OTHER";
}

export function getRegionPriorityChain(
  region?: Region | string | null,
): readonly string[] {
  return REGION_PRIORITY_CHAIN[normalizeCatalogRegion(region)];
}

/** Map catalog region to ScreenScraper search code (`NTSC-J` -> `jp`, `NTSC-U` -> `us`, `PAL` -> `eu`). */
export function regionToSsSearchCode(
  region?: Region | string | null,
): "jp" | "us" | "eu" | null {
  if (!region) return null;
  const normalized = normalizeCatalogRegion(region);
  switch (normalized) {
    case "NTSC-J":
      return "jp";
    case "NTSC-U":
      return "us";
    case "PAL":
      return "eu";
    default:
      return null;
  }
}

function ssCodesToCatalogRegion(codes: string[]): Region | null {
  for (const raw of codes) {
    const code = normalizeSsRegionCode(raw);
    if (code === "jp" || code === "asi") return "NTSC-J";
    if (code === "us") return "NTSC-U";
    if (code === "eu" || code === "uk" || code === "de" || code === "fr") {
      return "PAL";
    }
    if (code === "wor") return "OTHER";
  }
  return null;
}

export function normalizeSsRegionCode(raw: string): string {
  const code = raw.trim().toLowerCase();
  if (!code) return "";
  return SS_REGION_ALIASES[code] ?? code;
}

function regionFromMediaUrl(url: string): string {
  try {
    const u = new URL(url);
    const q = u.searchParams.get("region");
    if (q) return normalizeSsRegionCode(q);
  } catch {
    // ignore invalid URL
  }
  const pathHit = url.match(
    /(?:^|[/_-])(jp|us|eu|wor|ss|fr|de|uk|asi|ame|kr|tw|cn|au|br)(?:[_./?-]|$)/i,
  );
  return pathHit?.[1] ? normalizeSsRegionCode(pathHit[1]) : "";
}

export function mediaRegionCodes(m: SsMedia): string[] {
  const raw =
    m.region != null && String(m.region).trim()
      ? String(m.region)
      : m.url
        ? regionFromMediaUrl(m.url)
        : "";
  if (!raw) return [];
  return [
    ...new Set(
      raw
        .split(/[,|;/]/)
        .map((p) => normalizeSsRegionCode(p))
        .filter(Boolean),
    ),
  ];
}

function isGameLevelMedia(m: SsMedia): boolean {
  const parent = (m.parent ?? "").trim().toLowerCase();
  return !parent || parent === "jeu";
}

/**
 * Select a media URL strictly following the catalog region priority chain:
 * - NTSC-J: ['jp', 'asi', 'wor', 'us', 'eu', 'ss']
 * - NTSC-U: ['us', 'wor', 'eu', 'jp', 'ss']
 * - PAL:    ['eu', 'uk', 'de', 'fr', 'wor', 'us', 'jp', 'ss']
 * - OTHER:  ['wor', 'us', 'eu', 'jp', 'ss']
 */
export function selectRegionalMedia(
  medias: SsMedia[],
  mediaTypes: readonly string[],
  region?: Region | string | null,
): string | null {
  const priority = getRegionPriorityChain(region);
  const typeRank = new Map(mediaTypes.map((t, i) => [t, i]));

  const matchingType = medias.filter(
    (m) =>
      typeof m.url === "string" &&
      m.url.length > 0 &&
      typeRank.has(m.type ?? ""),
  );
  if (!matchingType.length) return null;

  const gameLevel = matchingType.filter(isGameLevelMedia);
  const pool = gameLevel.length > 0 ? gameLevel : matchingType;

  const candidates = pool.map((m) => ({
    url: m.url!,
    codes: mediaRegionCodes(m),
    typeIdx: typeRank.get(m.type!)!,
  }));

  const findBest = (pred: (c: (typeof candidates)[number]) => boolean) => {
    let best: (typeof candidates)[number] | null = null;
    for (const c of candidates) {
      if (!pred(c)) continue;
      if (!best || c.typeIdx < best.typeIdx) best = c;
    }
    return best?.url ?? null;
  };

  for (const code of priority) {
    const hit = findBest((c) => c.codes.includes(code));
    if (hit) return hit;
  }

  const unscoped = findBest((c) => c.codes.length === 0);
  if (unscoped) return unscoped;

  return findBest(() => true);
}

/**
 * Select localized game title using regional priority chain while respecting
 * user locale preference, without affecting region-specific media selection.
 */
export function selectRegionalTitle(
  noms: SsName[],
  region?: Region | string | null,
  _locale?: Locale | string | null,
  fallback?: string | null,
): string | null {
  const priority = getRegionPriorityChain(region);
  for (const code of priority) {
    const hit = noms.find((n) => {
      const codes = String(n.region ?? n.langue ?? "")
        .split(/[,|;/]/)
        .map((p) => normalizeSsRegionCode(p))
        .filter(Boolean);
      return codes.includes(code) && Boolean(n.text?.trim());
    });
    if (hit?.text) return hit.text.trim();
  }
  const any = noms.find((n) => n.text?.trim());
  return any?.text?.trim() ?? fallback ?? null;
}

export function selectJapaneseTitle(
  noms: SsName[],
  mainTitle?: string | null,
): string | null {
  for (const n of noms) {
    const codes = String(n.region ?? n.langue ?? "")
      .split(/[,|;/]/)
      .map((p) => normalizeSsRegionCode(p))
      .filter(Boolean);
    const text = n.text?.trim();
    if (!text) continue;
    if (codes.includes("jp")) {
      if (mainTitle && text.toLowerCase() === mainTitle.trim().toLowerCase()) {
        continue;
      }
      return text;
    }
  }
  return null;
}

/** ScreenScraper often returns a single object instead of a one-element array. */
function asArray<T>(value: unknown): T[] {
  if (value == null) return [];
  if (Array.isArray(value)) return value as T[];
  if (typeof value === "object") {
    const obj = value as Record<string, unknown>;
    // Single node with `text` or `url` rather than an indexed map of nodes
    if ("text" in obj || "url" in obj || "id" in obj && "noms" in obj) {
      return [value as T];
    }
    return Object.values(obj) as T[];
  }
  return [value as T];
}

function extractTextField(value: unknown): string | null {
  if (value == null) return null;
  if (typeof value === "string") {
    const trimmed = value.trim();
    return trimmed || null;
  }
  if (typeof value === "number") {
    return Number.isFinite(value) ? String(value) : null;
  }
  if (typeof value === "object") {
    const obj = value as { text?: unknown; nom?: unknown };
    if (typeof obj.text === "string" && obj.text.trim()) return obj.text.trim();
    if (typeof obj.nom === "string" && obj.nom.trim()) return obj.nom.trim();
  }
  return null;
}

function parseReleaseDate(
  rawDates: unknown,
  region?: Region | string | null,
): { releaseDate: string | null; year: number | null } {
  const dates = asArray<SsDatedText | string>(rawDates);
  const priority = getRegionPriorityChain(region);

  const normalizedEntries = dates
    .map((entry) => {
      if (typeof entry === "string") {
        return { codes: [] as string[], text: entry.trim() };
      }
      const codes = String(entry?.region ?? "")
        .split(/[,|;/]/)
        .map((p) => normalizeSsRegionCode(p))
        .filter(Boolean);
      return { codes, text: (entry?.text ?? "").trim() };
    })
    .filter((e) => e.text.length > 0);

  let chosen: string | null = null;
  for (const code of priority) {
    const hit = normalizedEntries.find((e) => e.codes.includes(code));
    if (hit) {
      chosen = hit.text;
      break;
    }
  }
  if (!chosen && normalizedEntries.length > 0) {
    chosen = normalizedEntries[0]!.text;
  }

  if (!chosen) return { releaseDate: null, year: null };
  const yearMatch = chosen.match(/\b(19\d{2}|20\d{2})\b/);
  const year = yearMatch ? Number(yearMatch[1]) : null;
  return { releaseDate: chosen, year };
}

function parseRating(rawNote: unknown): number | null {
  const text = extractTextField(rawNote);
  if (!text) return null;
  const num = Number(text.replace(",", "."));
  if (!Number.isFinite(num) || num <= 0) return null;
  // ScreenScraper `note` is on a 0–20 scale; normalize >10 values to 0–10.
  const scaled = num > 10 && num <= 20 ? num / 2 : num;
  return Math.round(scaled * 10) / 10;
}

function parseGenres(jeu: Record<string, unknown>, locale?: Locale | string): string[] {
  const genres = asArray<{
    id?: string | number;
    noms?: unknown;
    nom_en?: string;
    nom_fr?: string;
  }>(jeu.genres);

  const out: string[] = [];
  const seen = new Set<string>();
  for (const g of genres) {
    const noms = asArray<{ langue?: string; text?: string }>(g.noms);
    const text =
      (locale === "uk" ? noms.find((n) => n.langue === "uk")?.text : undefined) ??
      noms.find((n) => n.langue === "en")?.text ??
      noms.find((n) => n.langue === "wor")?.text ??
      noms[0]?.text ??
      g.nom_en ??
      g.nom_fr ??
      null;
    if (!text) continue;
    const tag = text.trim();
    if (!tag) continue;
    const key = tag.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(tag);
  }
  return out;
}

function extractApiError(data: Record<string, unknown>): string | null {
  const response = data.response as Record<string, unknown> | undefined;
  const erreur = response?.erreur ?? data.erreur;
  if (typeof erreur === "string" && erreur.trim()) return erreur.trim();
  return null;
}

function isNotFoundMessage(msg: string): boolean {
  return /non trouv|not found|introuvable|aucun jeu/i.test(msg);
}

export interface LookupByHashOptions {
  crc: string;
  md5: string;
  sha1: string;
  systemShortName: string;
  romFilename?: string;
  romSize?: number;
  title?: string;
  /** Item catalog region — strictly controls regional media & metadata priority. */
  region?: Region | string | null;
  /** @deprecated Ignored for cover selection; scraping is decoupled from physical condition. */
  condition?: GameCondition | string | null;
  locale?: Locale;
}

export interface LookupBySerialOptions {
  serial: string;
  systemShortName: string;
  region?: Region | string | null;
  /** @deprecated Ignored for cover selection; scraping is decoupled from physical condition. */
  condition?: GameCondition | string | null;
  locale?: Locale;
}

export interface LookupByTitleOptions {
  title: string;
  systemShortName: string;
  region?: Region | string | null;
  locale?: Locale;
}

/** Regions declared on the ROM entry that matched our hashes. */
function romRegionCodes(
  jeu: Record<string, unknown>,
  opts: Pick<LookupByHashOptions, "crc" | "md5" | "sha1">,
): string[] {
  const roms = asArray<Record<string, unknown>>(jeu.roms);
  const sha1 = opts.sha1.toLowerCase();
  const md5 = opts.md5.toLowerCase();
  const crc = opts.crc.toLowerCase();

  const matched =
    roms.find((r) => String(r.romsha1 ?? r.sha1 ?? "").toLowerCase() === sha1) ??
    roms.find((r) => String(r.rommd5 ?? r.md5 ?? "").toLowerCase() === md5) ??
    roms.find((r) => String(r.romcrc ?? r.crc ?? "").toLowerCase() === crc) ??
    null;

  if (!matched) return [];

  const raw =
    matched.romregions ??
    matched.regions ??
    (matched.regions_shortname as unknown) ??
    "";

  if (typeof raw === "string") {
    return raw
      .split(/[,|;/]/)
      .map((p) => normalizeSsRegionCode(p))
      .filter(Boolean);
  }
  if (Array.isArray(raw)) {
    return raw.map((p) => normalizeSsRegionCode(String(p))).filter(Boolean);
  }
  if (raw && typeof raw === "object") {
    const short = (raw as { regions_shortname?: unknown }).regions_shortname;
    return asArray<string>(short)
      .map((p) => normalizeSsRegionCode(String(p)))
      .filter(Boolean);
  }
  return [];
}

export type ParseJeuOptions = {
  region?: Region | string | null;
  systemShortName?: string | null;
  romRegions?: string[];
  locale?: Locale | string | null;
};

function resolveEffectiveRegion(opts: ParseJeuOptions): {
  effectiveRegion: Region;
  detectedRegion: Region | null;
} {
  if (opts.region && String(opts.region).trim()) {
    const explicit = normalizeCatalogRegion(opts.region);
    return { effectiveRegion: explicit, detectedRegion: explicit };
  }

  const fromRom = opts.romRegions?.length
    ? ssCodesToCatalogRegion(opts.romRegions)
    : null;
  if (fromRom) {
    return { effectiveRegion: fromRom, detectedRegion: fromRom };
  }

  if (opts.systemShortName?.trim().toLowerCase() === "famicom") {
    return { effectiveRegion: "NTSC-J", detectedRegion: "NTSC-J" };
  }

  return { effectiveRegion: "OTHER", detectedRegion: null };
}

export function parseJeuToResult(
  jeu: Record<string, unknown>,
  opts: ParseJeuOptions = {},
): ScreenScraperResult {
  const id = String(jeu.id ?? "");
  const noms = asArray<SsName>(jeu.noms);
  const synopsis = asArray<{ text?: string; langue?: string }>(jeu.synopsis);
  const medias = asArray<SsMedia>(jeu.medias);
  const romRegions = opts.romRegions ?? [];
  const locale = opts.locale ?? "en";

  const { effectiveRegion, detectedRegion } = resolveEffectiveRegion(opts);

  const title = selectRegionalTitle(
    noms,
    effectiveRegion,
    locale,
    typeof jeu.nom === "string" ? jeu.nom : null,
  );
  const altTitle =
    effectiveRegion === "NTSC-J" || detectedRegion === "NTSC-J"
      ? selectJapaneseTitle(noms, title)
      : null;

  const description =
    (locale === "uk" ? synopsis.find((s) => s.langue === "uk")?.text : undefined) ??
    synopsis.find((s) => s.langue === "en")?.text ??
    synopsis.find((s) => s.langue === "wor")?.text ??
    synopsis[0]?.text ??
    null;

  const box2dUrl = selectRegionalMedia(medias, BOX_2D_TYPES, effectiveRegion);
  const support2dUrl = selectRegionalMedia(
    medias,
    SUPPORT_2D_TYPES,
    effectiveRegion,
  );
  const marqueeUrl = selectRegionalMedia(medias, MARQUEE_TYPES, effectiveRegion);
  const screenshotUrl = selectRegionalMedia(
    medias,
    SCREENSHOT_TYPES,
    effectiveRegion,
  );
  const titleScreenUrl = selectRegionalMedia(
    medias,
    TITLESCREEN_TYPES,
    effectiveRegion,
  );

  // Decoupled from physical condition: always pull clean reference cover (`box-2D` first).
  const coverUrl =
    box2dUrl ?? selectRegionalMedia(medias, COVER_FALLBACK_TYPES, effectiveRegion);

  const developer = extractTextField(jeu.developpeur);
  const publisher = extractTextField(jeu.editeur);
  const { releaseDate, year } = parseReleaseDate(jeu.dates, effectiveRegion);
  const players = extractTextField(jeu.joueurs);
  const rating = parseRating(jeu.note);

  const media: ScrapedMedia = {
    box2dUrl,
    support2dUrl,
    marqueeUrl,
    screenshotUrl,
    titleScreenUrl,
  };

  const trackedMediaTypes = new Set<string>([
    ...BOX_2D_TYPES,
    ...COVER_FALLBACK_TYPES,
    ...SUPPORT_2D_TYPES,
    ...MARQUEE_TYPES,
    ...SCREENSHOT_TYPES,
    ...TITLESCREEN_TYPES,
  ]);

  const rawPayload: Record<string, unknown> = {
    id: jeu.id,
    noms: jeu.noms,
    synopsis: jeu.synopsis,
    genres: jeu.genres,
    developpeur: jeu.developpeur,
    editeur: jeu.editeur,
    dates: jeu.dates,
    joueurs: jeu.joueurs,
    note: jeu.note,
    systemeid: jeu.systemeid,
    effectiveRegion,
    romRegions,
    coverMedia: medias
      .filter((m) => trackedMediaTypes.has(m.type ?? ""))
      .slice(0, 50)
      .map((m) => ({
        type: m.type,
        region: m.region ?? null,
        parent: m.parent ?? null,
        codes: mediaRegionCodes(m),
        url: m.url,
      })),
  };

  return {
    externalId: id,
    title,
    altTitle,
    description,
    coverUrl,
    genres: parseGenres(jeu, locale ?? undefined),
    developer,
    publisher,
    releaseDate,
    year,
    players,
    rating,
    media,
    detectedRegion,
    rawPayload,
  };
}

export class ScreenScraperError extends Error {
  readonly status?: number;
  readonly retryable: boolean;

  constructor(message: string, opts?: { status?: number; retryable?: boolean }) {
    super(message);
    this.name = "ScreenScraperError";
    this.status = opts?.status;
    this.retryable = opts?.retryable ?? false;
  }
}

export async function isScreenScraperConfigured(): Promise<boolean> {
  return (await getConfig()) !== null;
}

async function fetchScreenScraperEndpoint(
  endpoint: "jeuInfos.php" | "jeuRecherche.php",
  extraParams: Record<string, string>,
  config: ScreenScraperConfig,
): Promise<Record<string, unknown> | null> {
  const params = new URLSearchParams({
    devid: config.devId,
    devpassword: config.devPassword,
    softname: config.softname,
    output: "json",
    ...(config.ssId && config.ssPassword
      ? { ssid: config.ssId, sspassword: config.ssPassword }
      : {}),
    ...extraParams,
  });

  const url = `${BASE_URL}/${endpoint}?${params}`;
  let response: Response;
  try {
    response = await fetch(url);
  } catch (err) {
    const detail = err instanceof Error ? err.message : String(err);
    throw new ScreenScraperError(
      `Не вдалося з’єднатися з ScreenScraper: ${detail}`,
      { retryable: true },
    );
  }

  const text = await response.text();
  const snippet = text.replace(/\s+/g, " ").trim().slice(0, 240);

  if (response.status === 404 || isNotFoundMessage(snippet)) {
    return null;
  }

  if (response.status === 429 || response.status >= 500) {
    throw new ScreenScraperError(
      `ScreenScraper тимчасово недоступний (HTTP ${response.status})${snippet ? `: ${snippet}` : ""}`,
      { status: response.status, retryable: true },
    );
  }

  if (!response.ok) {
    if (/sandbox network policy|not on allow list/i.test(snippet)) {
      throw new ScreenScraperError(
        "Вихідний доступ до api.screenscraper.fr заблоковано середовищем (sandbox/firewall). Запустіть backend з повним мережевим доступом або дозвольте HTTPS з контейнера.",
        { status: response.status, retryable: false },
      );
    }
    if (response.status === 403) {
      throw new ScreenScraperError(
        `ScreenScraper відхилив запит (HTTP 403). Перевірте devid/devpassword/softname і вихідний доступ сервера до api.screenscraper.fr.${snippet ? ` Відповідь: ${snippet}` : ""}`,
        { status: 403, retryable: false },
      );
    }
  }

  let data: Record<string, unknown>;
  try {
    data = JSON.parse(text) as Record<string, unknown>;
  } catch {
    throw new ScreenScraperError(
      `ScreenScraper повернув не-JSON (HTTP ${response.status}): ${text.slice(0, 180)}`,
      { status: response.status, retryable: response.status === 429 || response.status >= 500 },
    );
  }

  const apiError = extractApiError(data);
  if (apiError) {
    if (isNotFoundMessage(apiError)) return null;
    const isRateLimit = /too many|quota|thread|429|maximum/i.test(apiError);
    throw new ScreenScraperError(`ScreenScraper: ${apiError}`, {
      status: response.status,
      retryable: isRateLimit,
    });
  }

  if (!response.ok) {
    throw new ScreenScraperError(`ScreenScraper API помилка: ${response.status}`, {
      status: response.status,
      retryable: response.status === 429 || response.status >= 500,
    });
  }

  return data;
}

async function fetchJeuInfos(
  extraParams: Record<string, string>,
  config: ScreenScraperConfig,
): Promise<Record<string, unknown> | null> {
  const data = await fetchScreenScraperEndpoint("jeuInfos.php", extraParams, config);
  if (!data) return null;
  const responseData = data.response as Record<string, unknown> | undefined;
  const jeu = (responseData?.jeu ?? data.jeu) as Record<string, unknown> | undefined;
  return jeu ?? null;
}

async function requireConfig(): Promise<ScreenScraperConfig> {
  const config = await getConfig();
  if (!config) {
    throw new Error(
      "ScreenScraper не налаштовано. Додайте credentials у Settings → Scraper або SCREENSCRAPER_DEV_ID / SCREENSCRAPER_DEV_PASSWORD",
    );
  }
  return config;
}

function extractTitleNumbers(value: string): string {
  return (value.match(/\d+/g) ?? []).join("|");
}

export function pickBestSearchMatch(
  jeux: Record<string, unknown>[],
  cleanTitle: string,
  systemeid: string | undefined,
  ssRegion: string | null,
): Record<string, unknown> | null {
  if (!jeux.length) return null;

  const target = cleanTitle.trim().toLowerCase();
  const targetNums = extractTitleNumbers(target);

  let best: { jeu: Record<string, unknown>; score: number; lenDiff: number } | null = null;
  for (const jeu of jeux) {
    let systemBonus = 0;
    const sysObj = jeu.systeme as { id?: unknown } | undefined;
    const jeuSystemId = String(sysObj?.id ?? jeu.systemeid ?? "");
    if (systemeid && systemeid !== "0") {
      if (jeuSystemId && jeuSystemId !== systemeid) continue;
      if (jeuSystemId === systemeid) systemBonus = 20;
    }

    let bestNomScore = -1000;
    let bestLenDiff = Number.MAX_SAFE_INTEGER;
    const noms = asArray<SsName>(jeu.noms);
    for (const nom of noms) {
      const text = (nom.text ?? "").trim().toLowerCase();
      if (!text) continue;
      const codes = String(nom.region ?? nom.langue ?? "")
        .split(/[,|;/]/)
        .map((p) => normalizeSsRegionCode(p));
      const isPreferredRegion = ssRegion ? codes.includes(ssRegion) : false;
      const regionBonus = isPreferredRegion ? 15 : 0;

      const textNums = extractTitleNumbers(text);
      const numbersMismatch = targetNums !== "" && textNums !== targetNums;

      let nomScore = 0;
      if (text === target) {
        nomScore = 120 + regionBonus;
      } else if (text.startsWith(target)) {
        nomScore = 80 + regionBonus - (numbersMismatch ? 60 : 0);
      } else if (target.startsWith(text)) {
        nomScore = 50 + regionBonus - (numbersMismatch ? 60 : 0);
      } else if (text.includes(target)) {
        nomScore = 40 + regionBonus - (numbersMismatch ? 40 : 0);
      } else if (isPreferredRegion) {
        nomScore = 20;
      }

      const lenDiff = Math.abs(text.length - target.length);
      if (nomScore > bestNomScore || (nomScore === bestNomScore && lenDiff < bestLenDiff)) {
        bestNomScore = nomScore;
        bestLenDiff = lenDiff;
      }
    }

    const totalScore = bestNomScore + systemBonus;
    if (
      !best ||
      totalScore > best.score ||
      (totalScore === best.score && bestLenDiff < best.lenDiff)
    ) {
      best = { jeu, score: totalScore, lenDiff: bestLenDiff };
    }
  }

  return best?.jeu ?? jeux[0] ?? null;
}

/**
 * Text search fallback via `jeuRecherche.php`, stripping No-Intro tags via
 * `parseRomFilename` + `cleanRomSearchTitle` and passing the detected region.
 */
export async function lookupByTitle(
  opts: LookupByTitleOptions,
): Promise<ScreenScraperResult | null> {
  const config = await requireConfig();
  const parsed = parseRomFilename(opts.title);
  const cleanTitle = cleanRomSearchTitle(opts.title);
  if (!cleanTitle) return null;

  const effectiveCatalogRegion =
    opts.region && String(opts.region).trim()
      ? normalizeCatalogRegion(opts.region)
      : parsed.region;
  const ssRegion = regionToSsSearchCode(effectiveCatalogRegion);
  const systemeid = opts.systemShortName
    ? mapPlatformToSystemId(opts.systemShortName) || undefined
    : undefined;

  const searchParams: Record<string, string> = {
    recherche: cleanTitle,
  };
  if (systemeid && systemeid !== "0") {
    searchParams.systemeid = systemeid;
  }
  if (ssRegion) {
    searchParams.region = ssRegion;
  }

  const data = await fetchScreenScraperEndpoint(
    "jeuRecherche.php",
    searchParams,
    config,
  );
  if (!data) return null;

  const responseData = data.response as Record<string, unknown> | undefined;
  const jeux = asArray<Record<string, unknown>>(responseData?.jeux ?? data.jeux);
  const best = pickBestSearchMatch(jeux, cleanTitle, systemeid, ssRegion);
  if (!best) return null;

  // Fetch full `jeuInfos.php?gameid=...` if `jeuRecherche.php` omitted medias.
  let fullJeu = best;
  if (!best.medias && best.id != null) {
    const byId = await fetchJeuInfos(
      {
        gameid: String(best.id),
        ...(systemeid && systemeid !== "0" ? { systemeid } : {}),
      },
      config,
    );
    if (byId) fullJeu = byId;
  }

  return parseJeuToResult(fullJeu, {
    region: effectiveCatalogRegion,
    systemShortName: opts.systemShortName,
    locale: opts.locale ?? config.locale,
  });
}

export async function lookupBySerial(
  opts: LookupBySerialOptions,
): Promise<ScreenScraperResult | null> {
  const config = await requireConfig();
  const systemeid = opts.systemShortName
    ? mapPlatformToSystemId(opts.systemShortName) || undefined
    : undefined;
  const variants = catalogIdSerialVariants(opts.serial);
  if (!variants.length) return null;

  for (const serialnum of variants) {
    const params: Record<string, string> = { serialnum };
    if (systemeid) params.systemeid = systemeid;
    const jeu = await fetchJeuInfos(params, config);
    if (!jeu) continue;
    return parseJeuToResult(jeu, {
      region: opts.region,
      systemShortName: opts.systemShortName,
      locale: opts.locale ?? config.locale,
    });
  }

  return null;
}

export async function lookupByHash(
  crcOrOpts: string | LookupByHashOptions,
  md5?: string,
  sha1?: string,
  systemShortName?: string,
): Promise<ScreenScraperResult | null> {
  const opts: LookupByHashOptions =
    typeof crcOrOpts === "string"
      ? {
          crc: crcOrOpts,
          md5: md5!,
          sha1: sha1!,
          systemShortName: systemShortName ?? "",
        }
      : crcOrOpts;

  const config = await requireConfig();
  const systemeid = opts.systemShortName
    ? mapPlatformToSystemId(opts.systemShortName) || undefined
    : undefined;
  const parsedFromFilename = opts.romFilename
    ? parseRomFilename(opts.romFilename)
    : null;
  const effectiveItemRegion =
    (opts.region && String(opts.region).trim() ? opts.region : null) ??
    parsedFromFilename?.region ??
    null;

  // 1) Hash-first lookup on `jeuInfos.php` (hashes + file size + systemeid, no filename noise).
  const hashParams: Record<string, string> = {
    crc: opts.crc.toLowerCase(),
    md5: opts.md5.toLowerCase(),
    sha1: opts.sha1.toLowerCase(),
    systemeid,
    romtype: "rom",
  };
  if (opts.romSize != null && Number.isFinite(opts.romSize)) {
    hashParams.romtaille = String(opts.romSize);
  }

  let jeu = await fetchJeuInfos(hashParams, config);

  // 2) Fallback: `romnom` on `jeuInfos.php` if exact hash did not match (e.g. headered/patched dump).
  if (!jeu && opts.romFilename) {
    const romNomParams: Record<string, string> = {
      systemeid,
      romtype: "rom",
      romnom: opts.romFilename,
    };
    if (opts.romSize != null && Number.isFinite(opts.romSize)) {
      romNomParams.romtaille = String(opts.romSize);
    }
    jeu = await fetchJeuInfos(romNomParams, config);
  }

  if (jeu) {
    const romRegions = romRegionCodes(jeu, opts);
    return parseJeuToResult(jeu, {
      region: effectiveItemRegion,
      systemShortName: opts.systemShortName,
      romRegions,
      locale: opts.locale ?? config.locale,
    });
  }

  // 3) Clean-name fallback via `jeuRecherche.php` with No-Intro tags stripped and detected region.
  const fallbackSource = opts.romFilename || opts.title;
  if (fallbackSource) {
    return lookupByTitle({
      title: fallbackSource,
      systemShortName: opts.systemShortName,
      region: effectiveItemRegion,
      locale: opts.locale ?? config.locale,
    });
  }

  return null;
}

export function mapPlatformToSystemId(shortName?: string | null): string {
  if (!shortName) return "";
  const key = shortName.trim().toLowerCase();
  const map: Record<string, string> = {
    nes: "3",
    famicom: "3",
    snes: "4",
    "super-nintendo": "4",
    gb: "9",
    "game-boy": "9",
    gbc: "10",
    "game-boy-color": "10",
    gba: "12",
    "game-boy-advance": "12",
    megadrive: "1",
    genesis: "1",
    "mega-drive": "1",
    n64: "14",
    "nintendo-64": "14",
    nds: "15",
    psp: "61",
    psx: "57",
    ps1: "57",
    playstation: "57",
    ps2: "58",
    "playstation-2": "58",
    wii: "16",
    gamecube: "13",
    gc: "13",
    dreamcast: "23",
    saturn: "22",
    ngp: "25",
    ngpc: "82",
    wonderswan: "45",
    wonderswancolor: "46",
  };
  return map[key] ?? "0";
}
