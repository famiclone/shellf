import type { GameCondition, Region } from "./index";

export type QuickAddCodeType = "serial" | "barcode" | "url";

export function parseFamiWikiPageTitle(raw: string): string | null {
  const match = raw.trim().match(/^https?:\/\/(?:www\.)?famiwiki\.net\/wiki\/([^?#\s]+)$/i);
  if (!match?.[1]) return null;
  try {
    return decodeURIComponent(match[1]).replace(/_/g, " ").trim() || null;
  } catch {
    return match[1].replace(/_/g, " ").trim() || null;
  }
}

export interface DetectedCodeInfo {
  code: string;
  codeType: QuickAddCodeType;
  groupSlug: string | null;
  region: Region | null;
}

export interface QuickAddEntry extends DetectedCodeInfo {
  condition: GameCondition;
}

export interface QuickAddLookupResultItem {
  code: string;
  codeType: QuickAddCodeType;
  status: "ready" | "duplicate" | "not_found";
  condition: GameCondition;
  title: string | null;
  altTitle: string | null;
  groupId: number | null;
  groupSlug: string | null;
  groupName: string | null;
  region: Region | null;
  releaseDate: string | null;
  description: string | null;
  genres: string[];
  coverUrl: string | null;
  boxCoverUrl?: string | null;
  cartCoverUrl?: string | null;
  existingItemId: number | null;
  error: string | null;
}

const CONDITION_ALIASES: Record<string, GameCondition> = {
  sealed: "sealed",
  new: "sealed",
  cib: "cib",
  boxed: "cib",
  complete: "cib",
  loose: "loose",
  cart: "cart_only",
  cart_only: "cart_only",
  cartonly: "cart_only",
  manual: "manual_only",
  manual_only: "manual_only",
  manualonly: "manual_only",
};

interface SerialRule {
  pattern: RegExp;
  groupSlug: string;
  region: Region | null;
}

const SERIAL_RULES: SerialRule[] = [
  // PlayStation 1 / 2
  { pattern: /^(SLPS|SCPS|SLPM|SCPM|PAPX|SLKA|SCAJ|PCPX|PBPX|ESPM|ALCH|TCPS|SIPS)-/i, groupSlug: "ps1", region: "NTSC-J" },
  { pattern: /^(SLUS|SCUS)-/i, groupSlug: "ps1", region: "NTSC-U" },
  { pattern: /^(SLES|SCES)-/i, groupSlug: "ps1", region: "PAL" },
  // Super Famicom / SNES
  { pattern: /^SHVC-/i, groupSlug: "snes", region: "NTSC-J" },
  { pattern: /^SNSP-/i, groupSlug: "snes", region: "PAL" },
  { pattern: /^SNS-/i, groupSlug: "snes", region: "NTSC-U" },
  // Game Boy / GBC / GBA
  { pattern: /^CGB-/i, groupSlug: "gbc", region: null },
  { pattern: /^AGB-/i, groupSlug: "gba", region: null },
  { pattern: /^DMG-/i, groupSlug: "gb", region: null },
  // Nintendo 64
  { pattern: /^NUS-/i, groupSlug: "n64", region: null },
  // NES / Famicom (including third-party FC prefixes like SQF-*, FMC-*)
  { pattern: /^(HVC|FMC|SQF)-/i, groupSlug: "famicom", region: "NTSC-J" },
  { pattern: /^NES-/i, groupSlug: "nes", region: null },
  // Nintendo Wii
  { pattern: /^RVL-/i, groupSlug: "wii", region: null },
  { pattern: /^R[A-Z0-9]{5}$/i, groupSlug: "wii", region: null },
  // Mega Drive / Genesis
  { pattern: /^(GM|T-\d)/i, groupSlug: "megadrive", region: null },
];

function inferRegionFromSuffix(code: string): Region | null {
  if (/-(JPN|JP|J)$/i.test(code)) return "NTSC-J";
  if (/-(USA|US|E|CAN)$/i.test(code)) return "NTSC-U";
  if (/-(EUR|PAL|UKV|FRA|NOE|ITA|ESP|AUS|EU)$/i.test(code)) return "PAL";
  return null;
}

function inferRegionFromBarcode(digits: string): Region | null {
  if (digits.length === 12) return "NTSC-U"; // UPC-A
  if (digits.length === 13) {
    if (digits.startsWith("49") || digits.startsWith("45")) return "NTSC-J"; // JAN
    if (digits.startsWith("0")) return "NTSC-U"; // EAN-13 wrapped UPC-A
    if (digits.startsWith("50") || digits.startsWith("40") || digits.startsWith("30")) {
      return "PAL";
    }
  }
  return null;
}

export function detectCodeInfo(rawCode: string): DetectedCodeInfo {
  const wikiTitle = parseFamiWikiPageTitle(rawCode);
  if (wikiTitle) {
    return {
      code: wikiTitle,
      codeType: "url",
      groupSlug: "famicom",
      region: "NTSC-J",
    };
  }

  const cleaned = rawCode
    .trim()
    .replace(/^[-–—*•:\s]+|[-–—*•:\s.]+$/g, "")
    .toUpperCase()
    .replace(/\s+/g, "-");
  const digitsOnly = cleaned.replace(/-/g, "");
  if (/^\d{8}$|^\d{12}$|^\d{13}$/.test(digitsOnly)) {
    return {
      code: digitsOnly,
      codeType: "barcode",
      groupSlug: null,
      region: inferRegionFromBarcode(digitsOnly),
    };
  }

  for (const rule of SERIAL_RULES) {
    if (rule.pattern.test(cleaned)) {
      return {
        code: cleaned,
        codeType: "serial",
        groupSlug: rule.groupSlug,
        region: rule.region ?? inferRegionFromSuffix(cleaned),
      };
    }
  }

  return {
    code: cleaned,
    codeType: "serial",
    groupSlug: null,
    region: inferRegionFromSuffix(cleaned),
  };
}

export function parseQuickAddInput(
  raw: string,
  defaultCondition: GameCondition,
): QuickAddEntry[] {
  const chunks = raw
    .split(/[\n,;]+/)
    .map((s) => s.trim())
    .filter(Boolean);

  const seen = new Set<string>();
  const results: QuickAddEntry[] = [];

  for (const chunk of chunks) {
    const strippedBullet = chunk.replace(/^\s*(?:[-–—*•+]+|\d+[.)])\s*/, "").trim();
    const firstToken = strippedBullet.split(/\s+/)[0] ?? "";
    const isWikiUrl = Boolean(parseFamiWikiPageTitle(firstToken));

    const stripped = isWikiUrl
      ? strippedBullet
      : strippedBullet.replace(/[-–—*•:\s.]+$/, "").trim();
    const tokens = stripped.split(/\s+/).filter(Boolean);
    if (tokens.length === 0) continue;

    let condition = defaultCondition;
    let codeToken = tokens[0]!;
    if (tokens.length >= 2) {
      const maybeCond = CONDITION_ALIASES[tokens[tokens.length - 1]!.toLowerCase()];
      if (maybeCond) {
        condition = maybeCond;
        codeToken = isWikiUrl ? tokens[0]! : tokens.slice(0, -1).join("-");
      }
    }

    const info = detectCodeInfo(codeToken);
    const dedupeKey = info.code.toLowerCase();
    if (!info.code || seen.has(dedupeKey)) continue;
    seen.add(dedupeKey);
    results.push({ ...info, condition });
  }

  return results;
}
