import { z } from "zod";

export * from "./quick-add";
export const GAME_CONDITIONS = [
  "sealed",
  "cib",
  "loose",
  "cart_only",
  "manual_only",
] as const;

export type GameCondition = (typeof GAME_CONDITIONS)[number];

export const GAME_CONDITION_LABELS: Record<GameCondition, string> = {
  sealed: "Запечатана",
  cib: "Повний комплект (CIB)",
  loose: "Без коробки",
  cart_only: "Тільки картридж",
  manual_only: "Тільки мануал",
};

/** PriceCharting price fields that map to item conditions. */
export type PriceChartingPriceKey =
  | "loose"
  | "cib"
  | "newPrice"
  | "boxOnly"
  | "manualOnly";

/**
 * Map Shellf condition → PriceCharting price column.
 * PriceCharting "Loose" = cart/disc only (no box/manual).
 */
export const CONDITION_TO_PRICECHARTING: Record<
  GameCondition,
  PriceChartingPriceKey
> = {
  sealed: "newPrice",
  cib: "cib",
  loose: "loose",
  cart_only: "loose",
  manual_only: "manualOnly",
};

export function pricechartingKeyForCondition(
  condition?: GameCondition | null,
): PriceChartingPriceKey | null {
  if (!condition) return null;
  return CONDITION_TO_PRICECHARTING[condition] ?? null;
}

export const MEDIA_TYPES = ["box", "manual", "photo"] as const;
export type MediaType = (typeof MEDIA_TYPES)[number];

export const MEDIA_SOURCES = ["scraped", "user_photo"] as const;
export type MediaSource = (typeof MEDIA_SOURCES)[number];

export const MEDIA_TYPE_LABELS: Record<MediaType, string> = {
  box: "Обкладинка",
  manual: "Мануал",
  photo: "Фото",
};

export const PATCH_FORMATS = ["ips", "bps"] as const;
export type PatchFormat = (typeof PATCH_FORMATS)[number];

export const SAVE_FORMATS = ["sram"] as const;
export type SaveFormat = (typeof SAVE_FORMATS)[number];

export const REGIONS = ["NTSC-J", "NTSC-U", "PAL", "OTHER"] as const;
export type Region = (typeof REGIONS)[number];

export const REGION_LABELS: Record<Region, string> = {
  "NTSC-J": "NTSC-J",
  "NTSC-U": "NTSC-U",
  PAL: "PAL",
  OTHER: "Other",
};

/** Map legacy geographic region codes to video standards. */
export const LEGACY_REGION_MAP: Record<string, Region> = {
  JP: "NTSC-J",
  US: "NTSC-U",
  EU: "PAL",
  AU: "PAL",
  KR: "OTHER",
  CN: "OTHER",
  OTHER: "OTHER",
  "NTSC-J": "NTSC-J",
  "NTSC-U": "NTSC-U",
  PAL: "PAL",
};

/**
 * Common dump / No-Intro parenthetical tags → catalog region.
 * Checked case-insensitively; longer / more specific keys first via Map order.
 */
const ROM_FILENAME_REGION_TAGS: Array<[string, Region]> = [
  ["ntsc-j", "NTSC-J"],
  ["ntsc-u", "NTSC-U"],
  ["ntsc-jpn", "NTSC-J"],
  ["ntsc-usa", "NTSC-U"],
  ["japan", "NTSC-J"],
  ["japanese", "NTSC-J"],
  ["usa", "NTSC-U"],
  ["america", "NTSC-U"],
  ["europe", "PAL"],
  ["european", "PAL"],
  ["australia", "PAL"],
  ["france", "PAL"],
  ["germany", "PAL"],
  ["spain", "PAL"],
  ["italy", "PAL"],
  ["sweden", "PAL"],
  ["world", "OTHER"],
  ["ntsc", "NTSC-U"],
  ["pal", "PAL"],
  ["jap", "NTSC-J"],
  ["jpn", "NTSC-J"],
  ["eur", "PAL"],
  ["uk", "PAL"],
  ["ue", "PAL"],
  ["ju", "NTSC-J"],
  ["jp", "NTSC-J"],
  ["us", "NTSC-U"],
  ["eu", "PAL"],
  ["au", "PAL"],
  ["fr", "PAL"],
  ["de", "PAL"],
  ["es", "PAL"],
  ["it", "PAL"],
  ["nl", "PAL"],
  ["sw", "PAL"],
  ["j", "NTSC-J"],
  ["u", "NTSC-U"],
  ["e", "PAL"],
  ["w", "OTHER"],
  ["a", "PAL"],
  ["f", "PAL"],
  ["g", "PAL"],
  ["s", "PAL"],
  ["i", "PAL"],
];

export interface ParsedRomFilename {
  /** Basename without extension, region tags stripped when recognized. */
  title: string;
  /** Detected region, or null if none found. */
  region: Region | null;
}

const PIRATE_FILENAME_RE = /\((?:pirate|bootleg|unl|unlicensed)\)|\[p\d*\]/i;

export function isPirateRomFilename(filename: string): boolean {
  const base = basenameWithoutExt(filename).trim();
  return Boolean(base && PIRATE_FILENAME_RE.test(base));
}

/**
 * Parse dump-style ROM filenames, e.g. "Super Mario Bros. (J).nes" →
 * title "Super Mario Bros.", region NTSC-J.
 */
export function parseRomFilename(filename: string): ParsedRomFilename {
  const base = basenameWithoutExt(filename).trim();
  if (!base) return { title: filename, region: null };

  let region: Region | null = null;
  let title = base;

  const tagRe = /\(([^)]+)\)/g;
  const toStrip: string[] = [];
  let match: RegExpExecArray | null;
  while ((match = tagRe.exec(base)) !== null) {
    const inner = match[1]!.trim();
    // Multi-codes like "JU", "UE", "JUE" — take first letter that maps
    const resolved = resolveFilenameRegionTag(inner);
    if (resolved) {
      if (!region) region = resolved;
      toStrip.push(match[0]!);
    }
  }

  for (const tag of toStrip) {
    title = title.replace(tag, "");
  }
  title = title.replace(/\s+/g, " ").replace(/\s+-\s+/g, " - ").trim();
  title = title.replace(/[\s._-]+$/g, "").trim() || base;

  return { title, region };
}

/**
 * Strip all remaining No-Intro / GoodTools parenthetical and bracketed tags
 * (e.g. "(Rev 1)", "(Unl)", "[!]", "[b1]") for text search queries.
 */
export function cleanRomSearchTitle(filenameOrTitle: string): string {
  const { title } = parseRomFilename(filenameOrTitle);
  const stripped = title
    .replace(/\([^)]*\)/g, " ")
    .replace(/\[[^\]]*\]/g, " ")
    .replace(/\s+/g, " ")
    .replace(/[\s._-]+$/g, "")
    .trim();
  return stripped || title.trim();
}

function basenameWithoutExt(filename: string): string {
  const name = filename.includes("/") || filename.includes("\\")
    ? filename.replace(/^.*[/\\]/, "")
    : filename;
  const dot = name.lastIndexOf(".");
  if (dot <= 0) return name;
  return name.slice(0, dot);
}

function resolveFilenameRegionTag(raw: string): Region | null {
  const normalized = raw.trim().toLowerCase().replace(/_/g, " ");
  if (!normalized) return null;

  for (const [tag, region] of ROM_FILENAME_REGION_TAGS) {
    if (normalized === tag) return region;
  }

  // Comma/slash lists: "Japan, USA" / "J/U"
  const parts = normalized.split(/[,/;+]+/).map((p) => p.trim()).filter(Boolean);
  if (parts.length > 1) {
    for (const part of parts) {
      const hit = resolveFilenameRegionTag(part);
      if (hit) return hit;
    }
  }

  // Compact multi-region codes without separators: "JU", "UE", "JUE"
  if (/^[juewa]+$/i.test(normalized) && normalized.length >= 2 && normalized.length <= 4) {
    for (const ch of normalized) {
      const hit = resolveFilenameRegionTag(ch);
      if (hit) return hit;
    }
  }

  return null;
}

export const TAG_PRESETS = [
  "Action",
  "Adventure",
  "Platformer",
  "RPG",
  "Shooter",
  "Puzzle",
  "Sports",
  "Racing",
  "Fighting",
  "Strategy",
  "Simulation",
  "Horror",
] as const;

export type TagPreset = (typeof TAG_PRESETS)[number];

/** @deprecated Use TAG_PRESETS */
export const GENRE_PRESETS = TAG_PRESETS;
/** @deprecated Use TagPreset */
export type GenrePreset = TagPreset;

/** Trim, drop empties, dedupe case-insensitively (keeps first casing). */
export function normalizeTagNames(names: string[] | null | undefined): string[] {
  if (!names?.length) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of names) {
    const tag = raw.trim().replace(/\s+/g, " ");
    if (!tag) continue;
    const key = tag.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(tag);
    if (out.length >= 20) break;
  }
  return out;
}

/** @deprecated Use normalizeTagNames */
export const normalizeGenres = normalizeTagNames;

export const createTagSchema = z.object({
  name: z.string().min(1).max(64),
});

export type CreateTagInput = z.infer<typeof createTagSchema>;

export interface Tag {
  id: number;
  name: string;
  slug: string;
  itemCount?: number;
}

export const DEFAULT_KINDS = [
  {
    slug: "game",
    name: "Game",
    isSystem: true,
    features: {
      emulator: true,
      rom: true,
      patches: true,
      saves: true,
      scrape: true,
    },
  },
  { slug: "audio", name: "Audio", isSystem: true, features: {} },
  { slug: "video", name: "Video", isSystem: true, features: {} },
  { slug: "card", name: "Card", isSystem: true, features: {} },
  { slug: "book", name: "Book", isSystem: true, features: {} },
  {
    slug: "wishlist",
    name: "Wishlist",
    isSystem: true,
    features: {},
  },
] as const;

/** Fixed item/group type slugs. */
export const KIND_SLUGS = DEFAULT_KINDS.map((k) => k.slug);
export type KindSlug = (typeof DEFAULT_KINDS)[number]["slug"];

/** Map legacy kind slugs onto the fixed set. */
export const LEGACY_KIND_SLUG_MAP: Record<string, KindSlug> = {
  game: "game",
  audio: "audio",
  video: "video",
  card: "card",
  book: "book",
  wishlist: "wishlist",
  figure: "card",
  lego: "card",
  disc: "video",
  cassette: "audio",
  other: "game",
};

/** Seed groups for game collections (migrated from old platforms). */
export const DEFAULT_GROUPS = [
  { name: "Nintendo Entertainment System", slug: "nes", emulatorCore: "nes", kindSlug: "game" },
  { name: "Family Computer", slug: "famicom", emulatorCore: "nes", kindSlug: "game" },
  { name: "Super Nintendo", slug: "snes", emulatorCore: "snes", kindSlug: "game" },
  { name: "Game Boy", slug: "gb", emulatorCore: "gb", kindSlug: "game" },
  { name: "Game Boy Color", slug: "gbc", emulatorCore: "gb", kindSlug: "game" },
  { name: "Game Boy Advance", slug: "gba", emulatorCore: "gba", kindSlug: "game" },
  { name: "Sega Mega Drive", slug: "megadrive", emulatorCore: "segaMD", kindSlug: "game" },
  { name: "Nintendo 64", slug: "n64", emulatorCore: "n64", kindSlug: "game" },
] as const;

export type KindFeatures = {
  emulator?: boolean;
  rom?: boolean;
  patches?: boolean;
  saves?: boolean;
  scrape?: boolean;
};

export function kindHasFeature(
  features: KindFeatures | null | undefined,
  feature: keyof KindFeatures,
): boolean {
  return Boolean(features?.[feature]);
}

export function isWishlistKind(
  kind: { slug?: string | null } | null | undefined,
): boolean {
  return kind?.slug === "wishlist";
}

export function slugify(input: string): string {
  return input
    .trim()
    .toLowerCase()
    .replace(/['"]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 48) || "item";
}

/** Trim product/catalog IDs (SLPS-11111, DMG-SM, …). Empty → null. */
export function normalizeCatalogId(value: string | null | undefined): string | null {
  if (value == null) return null;
  const trimmed = value.trim().replace(/\s+/g, " ");
  return trimmed.length ? trimmed.slice(0, 48) : null;
}

/**
 * Serial/catalog variants for ScreenScraper lookup (serialnum param).
 * Tries SLPS-11111, SLPS 11111, DMG-SM, etc.
 */
export function catalogIdSerialVariants(value: string | null | undefined): string[] {
  const normalized = normalizeCatalogId(value);
  if (!normalized) return [];

  const upper = normalized.toUpperCase();
  const out = new Set<string>();
  out.add(upper);
  out.add(upper.replace(/\s+/g, "-"));

  const spaced = upper.match(/^([A-Z]{2,4})\s+([A-Z0-9][A-Z0-9-]*)$/);
  if (spaced) out.add(`${spaced[1]}-${spaced[2]}`);

  const compact = upper.match(/^([A-Z]{2,4})([0-9][0-9-]*)$/);
  if (compact) out.add(`${compact[1]}-${compact[2]}`);

  for (const variant of [...out]) {
    const strippedRegion = variant.replace(/-(?:JPN|JP|USA|US|EUR|EU|PAL|ASI|KOR|J|E)$/i, "");
    if (strippedRegion && strippedRegion !== variant) {
      out.add(strippedRegion);
    }
  }

  return [...out];
}

/**
 * Cover aspect ratios keyed by group slug (legacy platform short names).
 * Values are CSS `width / height` for the card slot.
 */
export const BOX_ART_ASPECT_RATIOS: Record<string, string> = {
  nes: "7 / 10",
  /** Portrait slot — landscape Famicom scans are rotated 90° to fit. */
  famicom: "7 / 9",
  snes: "11 / 15",
  gb: "3 / 5",
  gbc: "3 / 5",
  gba: "9 / 13",
  megadrive: "2 / 3",
  n64: "4 / 5",
};

export const COVER_ROTATIONS = [0, 90, 180, 270] as const;
export type CoverRotation = (typeof COVER_ROTATIONS)[number];

export function normalizeCoverRotation(value: unknown): CoverRotation {
  const n = Number(value);
  if (n === 90 || n === 180 || n === 270) return n;
  return 0;
}

export function nextCoverRotation(current: CoverRotation): CoverRotation {
  const idx = COVER_ROTATIONS.indexOf(normalizeCoverRotation(current));
  return COVER_ROTATIONS[(idx + 1) % COVER_ROTATIONS.length]!;
}

export const DEFAULT_BOX_ART_ASPECT_RATIO = "2 / 3";

export function getBoxArtAspectRatio(slug?: string | null): string {
  if (!slug) return DEFAULT_BOX_ART_ASPECT_RATIO;
  return BOX_ART_ASPECT_RATIOS[slug] ?? DEFAULT_BOX_ART_ASPECT_RATIO;
}

/** Parse CSS aspect like `"7 / 9"` → width/height number. */
export function parseAspectRatio(ratio: string): number | null {
  const m = ratio.trim().match(/^([\d.]+)\s*\/\s*([\d.]+)$/);
  if (!m) return null;
  const w = Number(m[1]);
  const h = Number(m[2]);
  if (!Number.isFinite(w) || !Number.isFinite(h) || h === 0) return null;
  return w / h;
}

/**
 * True when image orientation is roughly the inverse of the platform slot
 * (e.g. slot 7/9 portrait, image 9/7 landscape) → rotate 90°.
 */
export function boxArtNeedsRotation(
  imageWidth: number,
  imageHeight: number,
  expectedAspect: string | number,
  tolerance = 0.22,
): boolean {
  if (!imageWidth || !imageHeight) return false;
  const expected =
    typeof expectedAspect === "number"
      ? expectedAspect
      : parseAspectRatio(expectedAspect);
  if (expected == null || expected <= 0) return false;

  const actual = imageWidth / imageHeight;
  const expectedPortrait = expected < 1 - 0.05;
  const expectedLandscape = expected > 1 + 0.05;
  const actualPortrait = actual < 1 - 0.05;
  const actualLandscape = actual > 1 + 0.05;

  // Need opposite orientation (ignore near-square pairs)
  if (expectedPortrait && !actualLandscape) return false;
  if (expectedLandscape && !actualPortrait) return false;
  if (!expectedPortrait && !expectedLandscape) return false;

  const inverse = 1 / expected;
  const rel = Math.abs(actual - inverse) / inverse;
  return rel <= tolerance;
}

export const kindFeaturesSchema = z.object({
  emulator: z.boolean().optional(),
  rom: z.boolean().optional(),
  patches: z.boolean().optional(),
  saves: z.boolean().optional(),
  scrape: z.boolean().optional(),
});

export const createKindSchema = z.object({
  name: z.string().min(1).max(64),
  slug: z.string().min(1).max(48).regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/).optional(),
  features: kindFeaturesSchema.optional(),
});

export const createGroupSchema = z.object({
  name: z.string().min(1),
  slug: z.string().min(1).max(48).regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/).optional(),
  description: z.string().optional().nullable(),
  kindId: z.number().int().positive(),
  emulatorCore: z.string().optional().nullable(),
});

export const updateGroupSchema = createGroupSchema.partial();

const itemFieldsSchema = z.object({
  title: z.string().min(1),
  kindId: z.number().int().positive().optional(),
  groupId: z.number().int().positive().optional(),
  /** @deprecated Use groupId */
  platformId: z.number().int().positive().optional(),
  isOwned: z.boolean().optional(),
  region: z.enum(REGIONS).optional().nullable(),
  purchasePrice: z.number().nonnegative().optional().nullable(),
  currency: z.string().max(8).optional().nullable(),
  purchaseDate: z.string().max(32).optional().nullable(),
  condition: z.enum(GAME_CONDITIONS).optional().nullable(),
  isPirate: z.boolean().optional().nullable(),
  notes: z.string().optional().nullable(),
  catalogId: z.string().max(48).optional().nullable(),
  /** Optional alternate / original title (e.g. Japanese title in kanji/kana). */
  altTitle: z.string().max(240).optional().nullable(),
  /** Main cover rotation in degrees (0, 90, 180, 270). */
  coverRotation: z.union([z.literal(0), z.literal(90), z.literal(180), z.literal(270)]).optional(),
  /** Tag IDs to attach (replaces existing when provided on update). */
  tagIds: z.array(z.number().int().positive()).max(20).optional().nullable(),
  /** Tag names to upsert and attach (merged with tagIds). */
  tags: z.array(z.string().min(1)).max(20).optional().nullable(),
  /** @deprecated Use tags */
  genres: z.array(z.string().min(1)).max(20).optional().nullable(),
  customMeta: z.record(z.unknown()).optional().nullable(),
});

export const createItemSchema = itemFieldsSchema.refine(
  (data) => (data.groupId ?? data.platformId) != null,
  { message: "groupId is required", path: ["groupId"] },
);

export const updateItemSchema = itemFieldsSchema
  .partial()
  .omit({ kindId: true })
  .extend({
    marketPrice: z.number().nonnegative().optional().nullable(),
    /** ScreenScraper / scraped description */
    description: z.string().optional().nullable(),
    /** Scraped cover URL; set null to clear */
    coverUrl: z.string().optional().nullable(),
  });

export const scrapePreviewSchema = z.object({
  groupId: z.number().int().positive(),
  catalogId: z.string().max(48).optional().nullable(),
  /** Optional alternate / original title (e.g. Japanese title in kanji/kana). */
  altTitle: z.string().max(240).optional().nullable(),
  title: z.string().max(200).optional().nullable(),
  region: z.enum(REGIONS).optional().nullable(),
  condition: z.enum(GAME_CONDITIONS).optional().nullable(),
});

export type CreateKindInput = z.infer<typeof createKindSchema>;
export type CreateGroupInput = z.infer<typeof createGroupSchema>;
export type UpdateGroupInput = z.infer<typeof updateGroupSchema>;
export type CreateItemInput = z.infer<typeof createItemSchema>;
export type UpdateItemInput = z.infer<typeof updateItemSchema>;
export type ScrapePreviewInput = z.infer<typeof scrapePreviewSchema>;

export interface ScrapedMedia {
  box2dUrl: string | null;
  support2dUrl: string | null;
  marqueeUrl: string | null;
  screenshotUrl: string | null;
  titleScreenUrl: string | null;
}

export interface ScrapePreviewResult {
  externalId: string;
  title: string | null;
  description: string | null;
  coverUrl: string | null;
  genres: string[];
  developer?: string | null;
  publisher?: string | null;
  releaseDate?: string | null;
  players?: string | null;
  rating?: number | null;
  media?: ScrapedMedia | null;
}

/** @deprecated Use DEFAULT_GROUPS */
export const DEFAULT_PLATFORMS = DEFAULT_GROUPS.map((g) => ({
  name: g.name,
  shortName: g.slug,
  emulatorCore: g.emulatorCore,
}));

/** @deprecated Use createGroupSchema */
export const createPlatformSchema = createGroupSchema;
/** @deprecated Use createItemSchema */
export const createGameSchema = createItemSchema;
/** @deprecated Use updateItemSchema */
export const updateGameSchema = updateItemSchema;

export type CreatePlatformInput = CreateGroupInput;
export type CreateGameInput = CreateItemInput;
export type UpdateGameInput = UpdateItemInput;

export const THEMES = ["dark", "light"] as const;
export type Theme = (typeof THEMES)[number];

export const LOCALES = ["en", "uk"] as const;
export type Locale = (typeof LOCALES)[number];

export const screenscraperSettingsSchema = z.object({
  softname: z.string().default("shellf"),
  devId: z.string().default(""),
  devPassword: z.string().default(""),
  ssId: z.string().default(""),
  ssPassword: z.string().default(""),
});

export const romLibrarySettingsSchema = z.object({
  /** Absolute path to roms root (`roms/gb/...`). Empty = disabled / use ROMS_DIR env. */
  path: z.string().default(""),
  /** When false, auto-scan is paused even if path is set. */
  enabled: z.boolean().default(true),
});

export const appSettingsDataSchema = z.object({
  theme: z.enum(THEMES).default("dark"),
  locale: z.enum(LOCALES).default("en"),
  screenscraper: screenscraperSettingsSchema.default({}),
  emulator: z.record(z.unknown()).default({}),
  romLibrary: romLibrarySettingsSchema.default({}),
});

export const updateAppSettingsSchema = z.object({
  theme: z.enum(THEMES).optional(),
  locale: z.enum(LOCALES).optional(),
  screenscraper: z
    .object({
      softname: z.string().optional(),
      devId: z.string().optional(),
      devPassword: z.string().optional(),
      ssId: z.string().optional(),
      ssPassword: z.string().optional(),
    })
    .optional(),
  emulator: z.record(z.unknown()).optional(),
  romLibrary: z
    .object({
      path: z.string().optional(),
      enabled: z.boolean().optional(),
    })
    .optional(),
});

export type AppSettingsData = z.infer<typeof appSettingsDataSchema>;
export type UpdateAppSettingsInput = z.infer<typeof updateAppSettingsSchema>;

export const DEFAULT_APP_SETTINGS: AppSettingsData = {
  theme: "dark",
  locale: "en",
  screenscraper: {
    softname: "shellf",
    devId: "",
    devPassword: "",
    ssId: "",
    ssPassword: "",
  },
  emulator: {},
  romLibrary: {
    path: "",
    enabled: true,
  },
};

/** Folder name under roms/ → group slug. Exact DEFAULT_GROUPS slugs also match. */
export const ROM_LIBRARY_FOLDER_ALIASES: Record<string, string> = {
  fc: "famicom",
  ps1: "psx",
  psx: "psx",
};

/** Groups auto-created when a library folder needs them. */
export const ROM_LIBRARY_AUTO_GROUPS: Array<{
  slug: string;
  name: string;
  emulatorCore: string | null;
}> = [
  { slug: "psx", name: "PlayStation", emulatorCore: null },
];

export interface RomLibraryScanResult {
  created: number;
  skipped: number;
  errors: string[];
  root: string | null;
}

export interface PublicAppSettings {
  theme: Theme;
  locale: Locale;
  screenscraper: {
    softname: string;
    devId: string;
    configured: boolean;
    ssId: string;
    userConfigured: boolean;
  };
  emulator: Record<string, unknown>;
  romLibrary: {
    path: string;
    enabled: boolean;
    /** Effective root after settings + ROMS_DIR env. */
    effectivePath: string | null;
  };
}

export interface Kind {
  id: number;
  slug: string;
  name: string;
  isSystem: boolean;
  features: KindFeatures;
}

export interface Group {
  id: number;
  name: string;
  slug: string;
  description: string | null;
  kindId: number | null;
  emulatorCore: string | null;
  itemCount?: number;
  kind?: Kind | null;
}

export interface RomFile {
  id: number;
  itemId: number;
  storagePath: string;
  originalFilename: string;
  crc32: string;
  md5: string;
  sha1: string;
  size: number;
}

export interface MediaAsset {
  id: number;
  itemId: number;
  type: MediaType;
  source?: MediaSource;
  storagePath: string;
  mimeType: string;
  originalFilename: string;
}

export interface Patch {
  id: number;
  itemId: number;
  name: string;
  format: PatchFormat;
  storagePath: string;
  originalFilename: string;
}

export interface Save {
  id: number;
  itemId: number;
  name: string;
  format: SaveFormat;
  storagePath: string;
  originalFilename: string;
  size: number;
}

export interface PriceChartingData {
  productId: string;
  productName: string;
  consoleName: string;
  loose: number | null;
  cib: number | null;
  newPrice: number | null;
  boxOnly: number | null;
  manualOnly: number | null;
  syncedAt: string;
  url: string;
}

export function priceForCondition(
  prices: Pick<
    PriceChartingData,
    PriceChartingPriceKey
  > | null | undefined,
  condition?: GameCondition | null,
): number | null {
  const key = pricechartingKeyForCondition(condition);
  if (!key || !prices) return null;
  return prices[key] ?? null;
}

export interface ScrapedMetadata {
  id: number;
  itemId: number;
  source: string;
  externalId: string | null;
  title: string | null;
  description: string | null;
  coverUrl: string | null;
  developer?: string | null;
  publisher?: string | null;
  releaseDate?: string | null;
  players?: string | null;
  rating?: number | null;
  media?: ScrapedMedia | null;
  marketPrice: number | null;
  marketPriceSyncedAt: string | null;
  pricecharting: PriceChartingData | null;
  rawPayload: Record<string, unknown> | null;
  syncedAt: string;
}

export interface Item {
  id: number;
  title: string;
  kindId: number;
  groupId: number;
  isOwned: boolean;
  region: Region | null;
  purchasePrice: number | null;
  currency: string | null;
  purchaseDate?: string | null;
  condition: GameCondition | null;
  isPirate: boolean;
  notes: string | null;
  /** Product / catalog code on box or cart (SLPS-11111, DMG-SM, …). */
  catalogId: string | null;
  /** Optional alternate / original title (e.g. Japanese title in kanji/kana). */
  altTitle: string | null;
  /** Main cover art rotation in degrees: 0, 90, 180, or 270. */
  coverRotation: CoverRotation;
  tags?: Tag[];
  /** @deprecated Use tags */
  genres?: string[];
  customMeta: Record<string, unknown> | null;
  createdAt: string;
  updatedAt: string;
  kind?: Kind;
  group?: Group;
  romFile?: RomFile | null;
  mediaAssets?: MediaAsset[];
  patches?: Patch[];
  saves?: Save[];
  scrapedMetadata?: ScrapedMetadata | null;
}

/** @deprecated Use Group */
export type Platform = Group & { shortName?: string; gameCount?: number };
/** @deprecated Use Item */
export type Game = Item & { platformId?: number; platform?: Group };

export interface DashboardPricedItem {
  id: number;
  title: string;
  groupId: number;
  groupName: string;
  marketValue: number;
  coverUrl: string | null;
}

export interface DashboardStats {
  totalItems: number;
  totalSpent: number;
  /** Sum of PriceCharting prices matching each item's condition (USD). */
  totalMarketValue: number;
  /** Items that contributed a market price to totalMarketValue. */
  marketPricedItems: number;
  byGroup: Array<{ groupId: number; name: string; count: number; spent: number }>;
  /** Highest PriceCharting values (by item condition). */
  topExpensive: DashboardPricedItem[];
  /** Lowest PriceCharting values (by item condition). */
  topCheapest: DashboardPricedItem[];
  /** @deprecated Use totalItems */
  totalGames?: number;
  /** @deprecated Use byGroup */
  byPlatform?: Array<{ platformId: number; name: string; count: number; spent: number }>;
}

// ─── Phase 2: Bulk ROM Import, Platform Auto-Detection & Canonical Matching ───

export interface RomExtensionSpec {
  /** Candidate EmulatorJS / RetroArch cores in priority order. */
  cores: readonly string[];
  /** Candidate group slugs in priority order. */
  slugs: readonly string[];
  /** True for multi-system disc/container formats that require unambiguous group match. */
  multiPlatform?: boolean;
}

/**
 * Deterministic registry mapping common retro ROM extensions to candidate
 * `emulatorCore` / platform slugs.
 */
export const ROM_EXTENSIONS: Record<string, RomExtensionSpec> = {
  ".nes": { cores: ["nes"], slugs: ["nes", "famicom"] },
  ".fds": { cores: ["nes"], slugs: ["famicom", "nes"] },
  ".sfc": { cores: ["snes"], slugs: ["snes", "sfc", "super-famicom", "super-nintendo"] },
  ".smc": { cores: ["snes"], slugs: ["snes", "sfc", "super-famicom", "super-nintendo"] },
  ".gb": { cores: ["gb"], slugs: ["gb", "game-boy"] },
  ".gbc": { cores: ["gbc", "gb"], slugs: ["gbc", "game-boy-color", "gb"] },
  ".gba": { cores: ["gba"], slugs: ["gba", "game-boy-advance"] },
  ".nds": { cores: ["nds", "melonds", "desmume"], slugs: ["nds", "ds", "nintendo-ds"] },
  ".md": { cores: ["segaMD", "genesis_plus_gx", "picodrive"], slugs: ["megadrive", "genesis", "mega-drive", "md"] },
  ".gen": { cores: ["segaMD", "genesis_plus_gx", "picodrive"], slugs: ["megadrive", "genesis", "mega-drive", "md"] },
  ".smd": { cores: ["segaMD", "genesis_plus_gx", "picodrive"], slugs: ["megadrive", "genesis", "mega-drive", "md"] },
  ".sms": { cores: ["segaMS", "smsplus", "genesis_plus_gx"], slugs: ["sms", "mastersystem", "master-system"] },
  ".gg": { cores: ["segaGG", "genesis_plus_gx"], slugs: ["gg", "gamegear", "game-gear"] },
  ".pce": { cores: ["pce", "mednafen_pce"], slugs: ["pce", "pcengine", "pc-engine", "turbografx-16", "tg16"] },
  ".n64": { cores: ["n64", "mupen64plus_next", "parallel_n64"], slugs: ["n64", "nintendo-64"] },
  ".z64": { cores: ["n64", "mupen64plus_next", "parallel_n64"], slugs: ["n64", "nintendo-64"] },
  ".v64": { cores: ["n64", "mupen64plus_next", "parallel_n64"], slugs: ["n64", "nintendo-64"] },
  ".cue": {
    cores: ["psx", "pcsx_rearmed", "mednafen_psx_hw", "segaCD", "saturn", "pce"],
    slugs: ["psx", "ps1", "playstation", "segacd", "saturn", "dreamcast"],
    multiPlatform: true,
  },
  ".chd": {
    cores: ["psx", "pcsx_rearmed", "mednafen_psx_hw", "segaCD", "saturn", "dreamcast"],
    slugs: ["psx", "ps1", "playstation", "segacd", "saturn", "dreamcast"],
    multiPlatform: true,
  },
  ".iso": {
    cores: ["psx", "psp", "ppsspp", "pcsx_rearmed", "segaCD", "saturn"],
    slugs: ["psx", "ps1", "psp", "playstation", "saturn", "dreamcast"],
    multiPlatform: true,
  },
  ".pbp": {
    cores: ["psp", "psx", "ppsspp", "pcsx_rearmed"],
    slugs: ["psp", "psx", "ps1"],
    multiPlatform: true,
  },
  ".zip": { cores: [], slugs: [], multiPlatform: true },
  ".7z": { cores: [], slugs: [], multiPlatform: true },
};

export function getRomExtension(filename: string): string | null {
  const clean = filename.trim();
  const base = clean.includes("/") || clean.includes("\\")
    ? clean.replace(/^.*[/\\]/, "")
    : clean;
  if (!base || base.startsWith(".")) return null;
  const dot = base.lastIndexOf(".");
  if (dot <= 0) return null;
  const ext = base.slice(dot).toLowerCase();
  return Object.prototype.hasOwnProperty.call(ROM_EXTENSIONS, ext) ? ext : null;
}

export function isSupportedRomFilename(filename: string): boolean {
  return getRomExtension(filename) !== null;
}

const FOLDER_SLUG_ALIASES: Record<string, readonly string[]> = {
  fc: ["famicom", "nes"],
  famicom: ["famicom"],
  "family-computer": ["famicom"],
  fds: ["famicom", "nes"],
  nes: ["nes"],
  "nintendo-entertainment-system": ["nes"],
  sfc: ["snes", "sfc", "super-famicom"],
  "super-famicom": ["snes", "sfc", "super-famicom"],
  snes: ["snes", "super-nintendo"],
  "super-nintendo": ["snes", "super-nintendo"],
  gb: ["gb", "game-boy"],
  "game-boy": ["gb", "game-boy"],
  gameboy: ["gb", "game-boy"],
  gbc: ["gbc", "game-boy-color"],
  "game-boy-color": ["gbc", "game-boy-color"],
  gameboycolor: ["gbc", "game-boy-color"],
  gba: ["gba", "game-boy-advance"],
  "game-boy-advance": ["gba", "game-boy-advance"],
  gameboyadvance: ["gba", "game-boy-advance"],
  nds: ["nds", "nintendo-ds", "ds"],
  ds: ["nds", "nintendo-ds", "ds"],
  "nintendo-ds": ["nds", "nintendo-ds", "ds"],
  md: ["megadrive", "genesis", "mega-drive", "md"],
  gen: ["megadrive", "genesis", "mega-drive", "md"],
  genesis: ["megadrive", "genesis", "mega-drive"],
  megadrive: ["megadrive", "genesis", "mega-drive"],
  "mega-drive": ["megadrive", "genesis", "mega-drive"],
  "sega-mega-drive": ["megadrive", "genesis", "mega-drive"],
  "sega-genesis": ["megadrive", "genesis", "mega-drive"],
  sms: ["sms", "mastersystem", "master-system"],
  mastersystem: ["sms", "mastersystem", "master-system"],
  "master-system": ["sms", "mastersystem", "master-system"],
  gg: ["gg", "gamegear", "game-gear"],
  gamegear: ["gg", "gamegear", "game-gear"],
  "game-gear": ["gg", "gamegear", "game-gear"],
  pce: ["pce", "pcengine", "pc-engine", "turbografx-16", "tg16"],
  pcengine: ["pce", "pcengine", "pc-engine"],
  "pc-engine": ["pce", "pcengine", "pc-engine"],
  tg16: ["pce", "turbografx-16", "tg16"],
  n64: ["n64", "nintendo-64"],
  "nintendo-64": ["n64", "nintendo-64"],
  ps1: ["psx", "ps1", "playstation"],
  psx: ["psx", "ps1", "playstation"],
  playstation: ["psx", "ps1", "playstation"],
  psp: ["psp"],
  saturn: ["saturn"],
  dreamcast: ["dreamcast"],
};

export type GroupTargetCandidate = Pick<Group, "id" | "name" | "slug" | "emulatorCore">;

function matchFolderToGroup(
  folderSegment: string,
  groups: readonly GroupTargetCandidate[],
): GroupTargetCandidate | null {
  const raw = folderSegment.trim().toLowerCase();
  if (!raw || raw.startsWith(".")) return null;
  const folderSlug = slugify(raw);

  // 1) Direct slug or name match
  for (const g of groups) {
    const gSlug = g.slug.trim().toLowerCase();
    const gName = g.name.trim().toLowerCase();
    if (gSlug === raw || gSlug === folderSlug || gName === raw || slugify(gName) === folderSlug) {
      return g;
    }
  }

  // 2) Alias match (ROM_LIBRARY_FOLDER_ALIASES + common retro folder names)
  const aliasCandidates: string[] = [];
  if (ROM_LIBRARY_FOLDER_ALIASES[raw]) {
    aliasCandidates.push(ROM_LIBRARY_FOLDER_ALIASES[raw]!);
  }
  const extra = FOLDER_SLUG_ALIASES[raw] ?? FOLDER_SLUG_ALIASES[folderSlug];
  if (extra) aliasCandidates.push(...extra);

  for (const candidateSlug of aliasCandidates) {
    const hit = groups.find((g) => g.slug.trim().toLowerCase() === candidateSlug);
    if (hit) return hit;
  }

  return null;
}

/**
 * Resolve target `groupId` for a dropped ROM path:
 * 1. If dropped inside a specific Platform/Group page (`explicitGroupId`), use it directly.
 * 2. Otherwise, match parent folder name from `fileRelativePath` against existing `groups`.
 * 3. Otherwise, match by file extension -> group `emulatorCore` / `slug`
 *    (for `.nes`, if both `famicom` and `nes` exist, route `NTSC-J` filenames to `famicom` and others to `nes`).
 * 4. If still ambiguous/unknown, return `null`.
 */
export function resolveTargetGroup(
  fileRelativePath: string,
  groups: readonly GroupTargetCandidate[],
  explicitGroupId?: number | null,
): number | null {
  if (explicitGroupId != null && Number.isFinite(explicitGroupId) && explicitGroupId > 0) {
    return explicitGroupId;
  }
  if (!groups.length) return null;

  const normalizedPath = fileRelativePath.replace(/\\/g, "/").replace(/^\/+/, "");
  const segments = normalizedPath.split("/").filter(Boolean);
  const filename = segments[segments.length - 1] ?? normalizedPath;

  // Step 2: Check parent folder names from innermost parent up to root
  for (let i = segments.length - 2; i >= 0; i--) {
    const matched = matchFolderToGroup(segments[i]!, groups);
    if (matched) return matched.id;
  }

  // Step 3: Match by file extension
  const ext = getRomExtension(filename);
  if (!ext) return null;
  const spec = ROM_EXTENSIONS[ext];
  if (!spec || (spec.slugs.length === 0 && spec.cores.length === 0)) {
    return null;
  }

  // Special Famicom vs NES routing for `.nes` (and `.fds`)
  if (ext === ".nes" || ext === ".fds") {
    const famicomGroup = groups.find((g) => {
      const s = g.slug.toLowerCase();
      return s === "famicom" || s === "fc";
    });
    const nesGroup = groups.find((g) => g.slug.toLowerCase() === "nes");
    if (famicomGroup && nesGroup) {
      if (ext === ".fds") return famicomGroup.id;
      const parsed = parseRomFilename(filename);
      return parsed.region === "NTSC-J" ? famicomGroup.id : nesGroup.id;
    }
  }

  if (spec.multiPlatform) {
    const slugSet = new Set(spec.slugs.map((s) => s.toLowerCase()));
    const coreSet = new Set(spec.cores.map((c) => c.toLowerCase()));
    const matched = groups.filter(
      (g) =>
        slugSet.has(g.slug.toLowerCase()) ||
        (g.emulatorCore ? coreSet.has(g.emulatorCore.toLowerCase()) : false),
    );
    return matched.length === 1 ? matched[0]!.id : null;
  }

  // Cartridge format: prefer explicit slug priority first (disambiguates e.g. `.gb` vs `.gbc`)
  for (const candidateSlug of spec.slugs) {
    const hit = groups.find((g) => g.slug.toLowerCase() === candidateSlug.toLowerCase());
    if (hit) return hit.id;
  }

  // Fallback to `emulatorCore` match if unambiguous
  const coreSet = new Set(spec.cores.map((c) => c.toLowerCase()));
  const byCore = groups.filter((g) =>
    g.emulatorCore ? coreSet.has(g.emulatorCore.toLowerCase()) : false,
  );
  if (byCore.length === 1) return byCore[0]!.id;

  return null;
}

const ROMAN_NUMERAL_MAP: Record<string, string> = {
  ii: "2",
  iii: "3",
  iv: "4",
  v: "5",
  vi: "6",
  vii: "7",
  viii: "8",
  ix: "9",
  xi: "11",
  xii: "12",
  xiii: "13",
  xiv: "14",
  xv: "15",
};

const ARTICLES = new Set(["the", "a"]);

/**
 * Canonicalize a game title for deduplication:
 * - Runs `cleanRomSearchTitle`
 * - Lowercases & normalizes Latin accents (`é` -> `e`) without breaking CJK/Cyrillic
 * - Strips leading/trailing articles (`the`, `a`) including `, The` suffixes
 * - Normalizes punctuation, apostrophes, hyphens, colons, and whitespace
 * - Normalizes common Roman numerals (`ii` -> `2`, `iii` -> `3`, etc.)
 */
export function canonicalizeGameTitle(rawTitle: string): string {
  const cleaned = cleanRomSearchTitle(rawTitle)
    .replace(/([A-Za-zÀ-ÖØ-öø-ÿ])/g, (ch) =>
      ch.normalize("NFD").replace(/[\u0300-\u036f]/g, ""),
    )
    .toLowerCase()
    .replace(/['’`]/g, "")
    .replace(/&/g, " and ");

  const rawTokens = cleaned
    .replace(/[^\p{L}\p{N}\s]+/gu, " ")
    .trim()
    .split(/\s+/)
    .filter(Boolean);

  if (rawTokens.length === 0) return "";

  const tokens = [...rawTokens];
  while (tokens.length > 1 && ARTICLES.has(tokens[0]!)) {
    tokens.shift();
  }
  while (tokens.length > 1 && ARTICLES.has(tokens[tokens.length - 1]!)) {
    tokens.pop();
  }

  const normalized = tokens.map((tok) => ROMAN_NUMERAL_MAP[tok] ?? tok);
  return normalized.join(" ");
}

function levenshteinDistance(a: string, b: string): number {
  if (a === b) return 0;
  if (!a.length) return b.length;
  if (!b.length) return a.length;

  let prev = new Uint16Array(b.length + 1);
  let curr = new Uint16Array(b.length + 1);
  for (let j = 0; j <= b.length; j++) prev[j] = j;

  for (let i = 1; i <= a.length; i++) {
    curr[0] = i;
    const ca = a.charCodeAt(i - 1);
    for (let j = 1; j <= b.length; j++) {
      const cost = ca === b.charCodeAt(j - 1) ? 0 : 1;
      curr[j] = Math.min(
        prev[j]! + 1,
        curr[j - 1]! + 1,
        prev[j - 1]! + cost,
      );
    }
    const tmp = prev;
    prev = curr;
    curr = tmp;
  }
  return prev[b.length]!;
}

function diceBigramSimilarity(a: string, b: string): number {
  if (a === b) return 1;
  if (a.length < 2 || b.length < 2) return 0;

  const counts = new Map<string, number>();
  for (let i = 0; i < a.length - 1; i++) {
    const bg = a.slice(i, i + 2);
    counts.set(bg, (counts.get(bg) ?? 0) + 1);
  }

  let intersection = 0;
  for (let i = 0; i < b.length - 1; i++) {
    const bg = b.slice(i, i + 2);
    const have = counts.get(bg) ?? 0;
    if (have > 0) {
      intersection += 1;
      counts.set(bg, have - 1);
    }
  }

  return (2 * intersection) / (a.length - 1 + (b.length - 1));
}

function extractNumericTokens(canonical: string): string {
  return (canonical.match(/\b\d+\b/g) ?? []).join(",");
}

/**
 * Compute normalized similarity `0..1` (combining Levenshtein and Sørensen–Dice
 * on canonicalized titles, while guarding against distinct sequel numbers like
 * `Mega Man 2` vs `Mega Man 3`).
 */
export function computeTitleSimilarity(a: string, b: string): number {
  const ca = canonicalizeGameTitle(a);
  const cb = canonicalizeGameTitle(b);
  if (!ca && !cb) return 1;
  if (!ca || !cb) return 0;
  if (ca === cb) return 1;

  const maxLen = Math.max(ca.length, cb.length);
  const levSim = 1 - levenshteinDistance(ca, cb) / maxLen;
  const diceSim = diceBigramSimilarity(ca, cb);
  const combined = Math.max(levSim, diceSim);

  // Prevent distinct sequels (e.g. "Mega Man 2" vs "Mega Man 3" or "Contra" vs "Contra 2")
  // from scoring above the fuzzy duplicate threshold.
  const numsA = extractNumericTokens(ca);
  const numsB = extractNumericTokens(cb);
  if (numsA !== numsB) {
    return Math.min(combined * 0.65, 0.75);
  }

  return combined;
}

// ─── FileSystem Entry Traversal (`webkitGetAsEntry` + `readEntries` loop) ───

export interface FileSystemEntryLike {
  isFile: boolean;
  isDirectory: boolean;
  name: string;
  fullPath?: string;
}

export interface FileSystemFileEntryLike extends FileSystemEntryLike {
  isFile: true;
  file: (
    successCallback: (file: File) => void,
    errorCallback?: (err: unknown) => void,
  ) => void;
}

export interface FileSystemDirectoryReaderLike {
  readEntries: (
    successCallback: (entries: FileSystemEntryLike[]) => void,
    errorCallback?: (err: unknown) => void,
  ) => void;
}

export interface FileSystemDirectoryEntryLike extends FileSystemEntryLike {
  isDirectory: true;
  createReader: () => FileSystemDirectoryReaderLike;
}

export interface DroppedRomCandidate {
  file: File;
  relativePath: string;
}

export interface TraversedDropResult {
  romFiles: DroppedRomCandidate[];
  ignoredCount: number;
}

/**
 * Read all child entries from a `FileSystemDirectoryReader`, looping until
 * `readEntries()` returns an empty batch (Chrome/Safari cap each batch at 100).
 */
export async function readAllDirectoryEntries(
  reader: FileSystemDirectoryReaderLike,
): Promise<FileSystemEntryLike[]> {
  const all: FileSystemEntryLike[] = [];
  while (true) {
    const batch = await new Promise<FileSystemEntryLike[]>((resolve, reject) => {
      reader.readEntries(resolve, (err) => reject(err));
    });
    if (!batch || batch.length === 0) break;
    all.push(...batch);
  }
  return all;
}

/**
 * Recursively traverse dropped `FileSystemEntry` items, filtering by supported
 * `ROM_EXTENSIONS` and counting ignored non-ROM files.
 */
export async function traverseFileSystemEntries(
  rootEntries: readonly FileSystemEntryLike[],
): Promise<TraversedDropResult> {
  const romFiles: DroppedRomCandidate[] = [];
  let ignoredCount = 0;

  async function visit(entry: FileSystemEntryLike, parentPath: string): Promise<void> {
    if (!entry || entry.name.startsWith(".")) {
      if (entry?.isFile) ignoredCount += 1;
      return;
    }

    const currentPath = parentPath ? `${parentPath}/${entry.name}` : entry.name;

    if (entry.isFile) {
      const fileEntry = entry as FileSystemFileEntryLike;
      let file: File;
      try {
        file = await new Promise<File>((resolve, reject) => {
          fileEntry.file(resolve, (err) => reject(err));
        });
      } catch {
        ignoredCount += 1;
        return;
      }

      const relPath =
        (file as File & { webkitRelativePath?: string }).webkitRelativePath?.trim() ||
        entry.fullPath?.replace(/^\/+/, "") ||
        currentPath;

      if (isSupportedRomFilename(file.name || entry.name)) {
        romFiles.push({ file, relativePath: relPath });
      } else {
        ignoredCount += 1;
      }
      return;
    }

    if (entry.isDirectory) {
      const dirEntry = entry as FileSystemDirectoryEntryLike;
      const reader = dirEntry.createReader();
      const children = await readAllDirectoryEntries(reader);
      for (const child of children) {
        await visit(child, currentPath);
      }
    }
  }

  for (const root of rootEntries) {
    await visit(root, "");
  }

  return { romFiles, ignoredCount };
}

export interface UploadRomTask {
  file: File;
  groupId: number;
  relativePath: string;
}

export const DEFAULT_BULK_CHUNK_MAX_FILES = 10;
export const DEFAULT_BULK_CHUNK_MAX_BYTES = 35 * 1024 * 1024; // 35 MB (< 100M Nginx limit)

/**
 * Partition ROM upload tasks into Nginx-safe chunks (<= maxFiles and <= maxBytes,
 * with single large ROM fallback when 1 file exceeds `maxBytes`).
 */
export function chunkRomUploadTasks<T extends { file: { size: number } }>(
  tasks: readonly T[],
  maxFiles = DEFAULT_BULK_CHUNK_MAX_FILES,
  maxBytes = DEFAULT_BULK_CHUNK_MAX_BYTES,
): T[][] {
  const chunks: T[][] = [];
  let current: T[] = [];
  let currentBytes = 0;

  for (const task of tasks) {
    const size = Math.max(0, task.file.size || 0);
    if (
      current.length > 0 &&
      (current.length >= maxFiles || currentBytes + size > maxBytes)
    ) {
      chunks.push(current);
      current = [];
      currentBytes = 0;
    }
    current.push(task);
    currentBytes += size;
    if (current.length >= maxFiles || currentBytes >= maxBytes) {
      chunks.push(current);
      current = [];
      currentBytes = 0;
    }
  }

  if (current.length > 0) {
    chunks.push(current);
  }

  return chunks;
}

// ─── Bulk Import & Scrape Queue API Contracts ───────────────────────────────

export const SCRAPE_JOB_STATUSES = [
  "pending",
  "processing",
  "completed",
  "unmatched",
  "conflict",
  "failed",
] as const;

export type ScrapeJobStatus = (typeof SCRAPE_JOB_STATUSES)[number];

export type BulkImportFileStatus =
  | "created"
  | "attached_to_existing"
  | "skipped_exact_duplicate"
  | "flagged_conflict"
  | "skipped_unsupported";

export interface BulkImportFileResult {
  filename: string;
  status: BulkImportFileStatus;
  itemId: number | null;
  conflictItemId?: number | null;
  jobId?: number | null;
  reason?: string | null;
}

export interface BulkImportSummary {
  created: number;
  attachedToExisting: number;
  skippedExactDuplicate: number;
  flaggedConflict: number;
  skippedUnsupported: number;
}

export interface BulkImportResponse {
  summary: BulkImportSummary;
  results: BulkImportFileResult[];
}

export interface ImportQueueItemSummary {
  id: number;
  title: string;
  region: Region | null;
  isOwned: boolean;
  groupId: number;
  groupName: string | null;
  romFilename: string | null;
  coverUrl: string | null;
}

export interface ImportQueueJobView {
  id: number;
  itemId: number;
  status: ScrapeJobStatus;
  conflictItemId: number | null;
  reason: string | null;
  searchQuery: string | null;
  attempts: number;
  error: string | null;
  createdAt: string;
  updatedAt: string;
  item: ImportQueueItemSummary | null;
  conflictItem: ImportQueueItemSummary | null;
}

export interface ImportQueueStatusCounts {
  pending: number;
  processing: number;
  completed: number;
  unmatched: number;
  conflict: number;
  failed: number;
  total: number;
}

export interface ImportQueueStatusResponse {
  counts: ImportQueueStatusCounts;
  activeJobs: ImportQueueJobView[];
  problemJobs: ImportQueueJobView[];
}

export const RESOLVE_IMPORT_JOB_ACTIONS = [
  "keep_both",
  "merge_into_existing",
  "retry_scrape",
  "dismiss",
] as const;

export type ResolveImportJobAction = (typeof RESOLVE_IMPORT_JOB_ACTIONS)[number];

export const resolveImportJobSchema = z.object({
  action: z.enum(RESOLVE_IMPORT_JOB_ACTIONS),
  query: z.string().max(200).optional().nullable(),
});

export type ResolveImportJobInput = z.infer<typeof resolveImportJobSchema>;
