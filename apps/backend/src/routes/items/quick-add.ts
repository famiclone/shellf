import { eq } from "drizzle-orm";
import { Hono } from "hono";
import { z } from "zod";
import {
  GAME_CONDITIONS,
  canonicalizeGameTitle,
  normalizeCatalogId,
  normalizeTagNames,
  parseQuickAddInput,
  REGIONS,
  type QuickAddLookupResultItem,
} from "@shellf/shared";
import { db } from "../../db";
import { groups, items, kinds, scrapedMetadata } from "../../db/schema";
import { lookupFamiWikiByCode, lookupFamiWikiByTitle } from "../../lib/famiwiki";
import { isWiiCode, lookupGameTdbByCode } from "../../lib/gametdb";
import {
  isGbHwDbCode,
  lookupGbHwDbByCode,
  type GbPlatformSlug,
} from "../../lib/gbhwdb";
import { isIgdbConfigured, lookupIgdbByTitle } from "../../lib/igdb";
import {
  isPlayStationCode,
  lookupPlayStationByCode,
} from "../../lib/psx-gamedb";
import {
  isSuperFamicomCode,
  lookupSuperFamicomByCode,
} from "../../lib/superfamicom";
import { localizeScrapedMedia } from "../../lib/scraped-media-cache";
import {
  isScreenScraperConfigured,
  lookupBySerial,
  lookupByTitle,
  type ScreenScraperResult,
} from "../../lib/screenscraper";
import { syncItemTags } from "../../lib/tags";
import { getItemOr404 } from "./helpers";
import { saveScreenScraperResult, scrapeItemFromSources } from "./scrape";

const LOOKUP_HIT_TTL_MS = 10 * 60 * 1000;
const LOOKUP_MISS_TTL_MS = 60 * 60 * 1000;
const LOOKUP_CACHE_MAX = 500;
const quickLookupCache = new Map<
  string,
  { result: ScreenScraperResult | null; expiresAt: number }
>();

function setScreenScraperCacheEntry(
  code: string,
  result: ScreenScraperResult | null,
  ttlMs: number,
) {
  const key = code.trim().toUpperCase();
  if (quickLookupCache.size >= LOOKUP_CACHE_MAX) {
    const now = Date.now();
    for (const [k, v] of quickLookupCache) {
      if (v.expiresAt <= now) quickLookupCache.delete(k);
    }
    if (quickLookupCache.size >= LOOKUP_CACHE_MAX) {
      const firstKey = quickLookupCache.keys().next().value;
      if (firstKey) quickLookupCache.delete(firstKey);
    }
  }
  quickLookupCache.set(key, {
    result,
    expiresAt: Date.now() + ttlMs,
  });
}

function cacheScreenScraperHit(code: string, result: ScreenScraperResult) {
  setScreenScraperCacheEntry(code, result, LOOKUP_HIT_TTL_MS);
}

function cacheScreenScraperMiss(code: string) {
  setScreenScraperCacheEntry(code, null, LOOKUP_MISS_TTL_MS);
}

function getCachedScreenScraperEntry(
  code: string,
): { result: ScreenScraperResult | null } | null {
  const key = code.trim().toUpperCase();
  const entry = quickLookupCache.get(key);
  if (!entry) return null;
  if (entry.expiresAt <= Date.now()) {
    quickLookupCache.delete(key);
    return null;
  }
  return { result: entry.result };
}

async function mapWithConcurrency<T, R>(
  items: T[],
  limit: number,
  fn: (item: T) => Promise<R>,
): Promise<R[]> {
  const results = new Array<R>(items.length);
  let nextIndex = 0;
  async function worker() {
    while (nextIndex < items.length) {
      const idx = nextIndex++;
      results[idx] = await fn(items[idx]!);
    }
  }
  const workers = Array.from({ length: Math.min(limit, items.length) }, () =>
    worker(),
  );
  await Promise.all(workers);
  return results;
}

const quickLookupSchema = z.object({
  raw: z.string().min(1),
  defaultCondition: z.enum(GAME_CONDITIONS).default("cib"),
  force: z.boolean().optional(),
});

const quickAddBatchSchema = z.object({
  isOwned: z.boolean().default(true),
  items: z
    .array(
      z.object({
        code: z.string().min(1),
        codeType: z.enum(["serial", "barcode", "url"]).optional(),
        title: z.string().min(1),
        altTitle: z.string().nullable().optional(),
        groupId: z.number().int().positive(),
        region: z.enum(REGIONS).nullable().optional(),
        condition: z.enum(GAME_CONDITIONS).default("cib"),
        releaseDate: z.string().nullable().optional(),
        description: z.string().nullable().optional(),
        genres: z.array(z.string()).optional(),
        coverUrl: z.string().nullable().optional(),
      }),
    )
    .min(1),
});

const quickLookupByTitleSchema = z.object({
  code: z.string().min(1),
  codeType: z.enum(["serial", "barcode", "url"]).default("serial"),
  title: z.string().min(1),
  groupId: z.number().int().positive().nullable().optional(),
  groupSlug: z.string().nullable().optional(),
  region: z.enum(REGIONS).nullable().optional(),
  condition: z.enum(GAME_CONDITIONS).default("cib"),
});

export const quickAddRoutes = new Hono();

quickAddRoutes.post("/quick-lookup", async (c) => {
  const body = await c.req.json().catch(() => null);
  const parsed = quickLookupSchema.safeParse(body);
  if (!parsed.success) {
    return c.json({ error: parsed.error.flatten() }, 400);
  }

  const entries = parseQuickAddInput(parsed.data.raw, parsed.data.defaultCondition);
  if (entries.length === 0) {
    return c.json({ items: [] });
  }

  const allGroups = await db.select().from(groups);
  const groupBySlug = new Map(allGroups.map((g) => [g.slug.toLowerCase(), g]));

  const existingRows = await db
    .select({
      id: items.id,
      title: items.title,
      catalogId: items.catalogId,
      groupId: items.groupId,
      region: items.region,
      condition: items.condition,
    })
    .from(items);

  const existingByCatalog = new Map<string, (typeof existingRows)[number]>();
  for (const row of existingRows) {
    const norm = normalizeCatalogId(row.catalogId);
    if (norm) existingByCatalog.set(norm.toUpperCase(), row);
  }

  const groupById = new Map(allGroups.map((g) => [g.id, g]));
  const ssReady = await isScreenScraperConfigured();

  const results = await mapWithConcurrency(
    entries,
    4,
    async (entry): Promise<QuickAddLookupResultItem> => {
      const isUrlEntry = entry.codeType === "url";
      const normCode = isUrlEntry
        ? null
        : (normalizeCatalogId(entry.code)?.toUpperCase() ?? entry.code);
      const dup = normCode ? existingByCatalog.get(normCode) : undefined;
      if (dup) {
        const grp = groupById.get(dup.groupId);
        return {
          code: entry.code,
          codeType: entry.codeType,
          status: "duplicate",
          condition: (dup.condition as QuickAddLookupResultItem["condition"]) ?? entry.condition,
          title: dup.title,
          altTitle: null,
          groupId: dup.groupId,
          groupSlug: grp?.slug ?? null,
          groupName: grp?.name ?? null,
          region: (dup.region as QuickAddLookupResultItem["region"]) ?? entry.region,
          releaseDate: null,
          description: null,
          genres: [],
          coverUrl: null,
          existingItemId: dup.id,
          error: "Already in collection",
        };
      }

      const matchedGroup = entry.groupSlug
        ? (groupBySlug.get(entry.groupSlug.toLowerCase()) ?? null)
        : null;

      const isFamiWikiCandidate =
        entry.codeType === "serial" &&
        (entry.code.startsWith("HVC-") ||
          entry.code.startsWith("NES-") ||
          matchedGroup?.slug === "famicom" ||
          matchedGroup?.slug === "nes");

      const isSfcCandidate =
        entry.codeType === "serial" &&
        (isSuperFamicomCode(entry.code) || matchedGroup?.slug === "snes");
      const isGbCandidate =
        entry.codeType === "serial" &&
        (isGbHwDbCode(entry.code) ||
          matchedGroup?.slug === "gb" ||
          matchedGroup?.slug === "gbc" ||
          matchedGroup?.slug === "gba");

      const isPsCandidate =
        entry.codeType === "serial" &&
        (isPlayStationCode(entry.code) ||
          matchedGroup?.slug === "ps1" ||
          matchedGroup?.slug === "psx" ||
          matchedGroup?.slug === "ps2");

      const isWiiCandidate =
        entry.codeType === "serial" &&
        (isWiiCode(entry.code) || matchedGroup?.slug === "wii");

      try {
        const wikiOpts = {
          region: entry.region,
          groupSlug: matchedGroup?.slug ?? entry.groupSlug,
        };
        const wiiHit = isWiiCandidate
          ? await lookupGameTdbByCode(entry.code).catch(() => null)
          : null;
        const psHit = isPsCandidate
          ? await lookupPlayStationByCode(entry.code, null).catch(() => null)
          : null;
        const gbHit = isGbCandidate
          ? await lookupGbHwDbByCode(
              entry.code,
              matchedGroup?.slug === "gb" ||
                matchedGroup?.slug === "gbc" ||
                matchedGroup?.slug === "gba"
                ? (matchedGroup.slug as GbPlatformSlug)
                : null,
            ).catch(() => null)
          : null;
        const sfcHit = isSfcCandidate
          ? await lookupSuperFamicomByCode(entry.code).catch(() => null)
          : null;
        let wikiHit = isUrlEntry
          ? await lookupFamiWikiByTitle(entry.code, wikiOpts)
          : isFamiWikiCandidate
            ? await lookupFamiWikiByCode(entry.code, wikiOpts)
            : null;
        const resolvedTitleHint =
          wikiHit?.title ??
          sfcHit?.title ??
          gbHit?.title ??
          psHit?.title ??
          wiiHit?.title ??
          null;
        const wantsFamicom =
          wikiOpts.groupSlug === "famicom" || wikiOpts.region === "NTSC-J";
        const preferredUrlCode = isUrlEntry && wikiHit?.codes.length
          ? (wantsFamicom
              ? (wikiHit.codes.find((c) => !/^NES-/i.test(c)) ?? null)
              : wikiHit.codes[0] ?? null)
          : null;
        const resolvedCode =
          isUrlEntry && preferredUrlCode ? preferredUrlCode : entry.code;
        const resolvedCodeType =
          isUrlEntry && preferredUrlCode ? ("serial" as const) : entry.codeType;
        let ssHit: ScreenScraperResult | null = null;
        let ssError: string | null = null;

        if (isUrlEntry && preferredUrlCode) {
          const urlDup = existingByCatalog.get(
            normalizeCatalogId(preferredUrlCode)?.toUpperCase() ?? preferredUrlCode,
          );
          if (urlDup) {
            const grp = groupById.get(urlDup.groupId);
            return {
              code: preferredUrlCode,
              codeType: "serial",
              status: "duplicate",
              condition: (urlDup.condition as QuickAddLookupResultItem["condition"]) ?? entry.condition,
              title: urlDup.title,
              altTitle: wikiHit.japaneseName ?? null,
              groupId: urlDup.groupId,
              groupSlug: grp?.slug ?? null,
              groupName: grp?.name ?? null,
              region: (urlDup.region as QuickAddLookupResultItem["region"]) ?? entry.region,
              releaseDate: null,
              description: null,
              genres: [],
              coverUrl: null,
              existingItemId: urlDup.id,
              error: "Already in collection",
            };
          }
        }

        const cachedEntry = parsed.data.force
          ? null
          : getCachedScreenScraperEntry(resolvedCode);
        if (cachedEntry) {
          ssHit = cachedEntry.result;
        } else if (ssReady) {
          if (resolvedTitleHint) {
            ssHit = await lookupByTitle({
              title: resolvedTitleHint,
              systemShortName: matchedGroup?.slug ?? entry.groupSlug ?? undefined,
              region: entry.region ?? undefined,
            }).catch((err) => {
              ssError = err instanceof Error ? err.message : String(err);
              return null;
            });
          } else if (!isUrlEntry) {
            ssHit = await lookupBySerial({
              serial: entry.code,
              systemShortName: matchedGroup?.slug ?? entry.groupSlug ?? undefined,
              region: entry.region ?? undefined,
            }).catch((err) => {
              ssError = err instanceof Error ? err.message : String(err);
              return null;
            });
          }
          if (ssHit) {
            cacheScreenScraperHit(resolvedCode, ssHit);
          } else if (!ssError && !isUrlEntry) {
            cacheScreenScraperMiss(resolvedCode);
          }
        }

        if (!ssHit && !wikiHit && !sfcHit && !gbHit && !psHit && !wiiHit && !isFamiWikiCandidate && entry.codeType === "serial") {
          wikiHit = await lookupFamiWikiByCode(entry.code, wikiOpts);
        }

        const igdbReady = isIgdbConfigured();
        let igdbHit = null;
        if (igdbReady && (resolvedTitleHint || (ssHit && (!ssHit.altTitle || !ssHit.description)))) {
          const searchTitle = ssHit?.title ?? resolvedTitleHint;
          if (searchTitle) {
            igdbHit = await lookupIgdbByTitle({
              title: searchTitle,
              groupSlug:
                wiiHit?.platformSlug ??
                psHit?.platformSlug ??
                matchedGroup?.slug ??
                gbHit?.platformSlug ??
                entry.groupSlug,
            }).catch(() => null);
          }
        }

        if (!ssHit && !wikiHit && !sfcHit && !gbHit && !psHit && !wiiHit && !igdbHit) {
          return {
            code: entry.code,
            codeType: entry.codeType,
            status: "not_found",
            condition: entry.condition,
            title: null,
            altTitle: null,
            groupId: matchedGroup?.id ?? null,
            groupSlug: matchedGroup?.slug ?? entry.groupSlug,
            groupName: matchedGroup?.name ?? null,
            region: entry.region,
            releaseDate: null,
            description: null,
            genres: [],
            coverUrl: null,
            existingItemId: null,
            error: ssError
              ? ssError
              : !ssReady && !igdbReady
                ? "ScreenScraper / IGDB not configured"
                : entry.codeType === "barcode"
                  ? "Barcode not found in ScreenScraper"
                  : "No match in FamiWiki, SuperFamicom, GBHWDB, ScreenScraper, or IGDB",
          };
        }

        const boxCoverUrl =
          ssHit?.coverUrl ??
          wikiHit?.coverUrl ??
          wiiHit?.coverUrl ??
          igdbHit?.coverUrl ??
          sfcHit?.screenshotUrl ??
          gbHit?.cartridgeUrl ??
          null;
        const cartCoverUrl =
          ssHit?.media?.support2dUrl ??
          wikiHit?.cartridgeUrl ??
          wiiHit?.discUrl ??
          gbHit?.cartridgeUrl ??
          null;
        const wantsCartArt =
          entry.condition === "cart_only" || entry.condition === "loose";
        const selectedCoverUrl = wantsCartArt
          ? (cartCoverUrl ?? boxCoverUrl)
          : (boxCoverUrl ?? cartCoverUrl);

        const resolvedGroup =
          (psHit
            ? (groupBySlug.get(psHit.platformSlug) ??
              (psHit.platformSlug === "psx" ? groupBySlug.get("ps1") : null) ??
              matchedGroup)
            : matchedGroup) ??
          (wiiHit
            ? (groupBySlug.get("wii") ?? null)
            : gbHit
              ? (groupBySlug.get(gbHit.platformSlug) ?? null)
              : sfcHit
                ? (groupBySlug.get("snes") ?? null)
                : wikiHit && !entry.code.startsWith("NES-")
                  ? (groupBySlug.get("famicom") ?? null)
                  : null);
        const resolvedRegion =
          entry.region ??
          wiiHit?.region ??
          psHit?.region ??
          gbHit?.region ??
          (wikiHit && resolvedGroup?.slug === "famicom" ? "NTSC-J" : null);

        return {
          code: resolvedCode,
          codeType: resolvedCodeType,
          status: "ready",
          condition: entry.condition,
          title:
            wikiHit?.title ??
            sfcHit?.title ??
            gbHit?.title ??
            psHit?.title ??
            wiiHit?.title ??
            ssHit?.title ??
            igdbHit!.title,
          altTitle:
            wikiHit?.japaneseName ??
            sfcHit?.japaneseName ??
            wiiHit?.japaneseName ??
            ssHit?.altTitle ??
            igdbHit?.altTitle ??
            null,
          groupId: resolvedGroup?.id ?? null,
          groupSlug: resolvedGroup?.slug ?? entry.groupSlug,
          groupName: resolvedGroup?.name ?? null,
          region: resolvedRegion,
          releaseDate:
            ssHit?.releaseDate ??
            wikiHit?.releaseDate ??
            sfcHit?.releaseDate ??
            psHit?.releaseDate ??
            igdbHit?.releaseDate ??
            gbHit?.year ??
            null,
          description:
            ssHit?.description ??
            igdbHit?.description ??
            wikiHit?.description ??
            wiiHit?.description ??
            sfcHit?.description ??
            (wikiHit?.japaneseName
              ? `${wikiHit.japaneseName}${wikiHit.altName ? ` · ${wikiHit.altName}` : ""}`
              : null),
          genres: ssHit?.genres?.length
            ? ssHit.genres
            : igdbHit?.genres?.length
              ? igdbHit.genres
              : sfcHit?.genres?.length
                ? sfcHit.genres
                : (psHit?.genres ?? []),
          coverUrl: selectedCoverUrl,
          boxCoverUrl,
          cartCoverUrl,
          existingItemId: null,
          error: null,
        };
      } catch (err) {
        return {
          code: entry.code,
          codeType: entry.codeType,
          status: "not_found",
          condition: entry.condition,
          title: null,
          altTitle: null,
          groupId: matchedGroup?.id ?? null,
          groupSlug: matchedGroup?.slug ?? entry.groupSlug,
          groupName: matchedGroup?.name ?? null,
          region: entry.region,
          releaseDate: null,
          description: null,
          genres: [],
          coverUrl: null,
          existingItemId: null,
          error: err instanceof Error ? err.message : "Lookup failed",
        };
      }
    },
  );

  return c.json({ items: results });
});

quickAddRoutes.post("/quick-lookup-title", async (c) => {
  const body = await c.req.json().catch(() => null);
  const parsed = quickLookupByTitleSchema.safeParse(body);
  if (!parsed.success) {
    return c.json({ error: parsed.error.flatten() }, 400);
  }

  const allGroups = await db.select().from(groups);
  const matchedGroup = parsed.data.groupId
    ? (allGroups.find((g) => g.id === parsed.data.groupId) ?? null)
    : parsed.data.groupSlug
      ? (allGroups.find((g) => g.slug.toLowerCase() === parsed.data.groupSlug!.toLowerCase()) ?? null)
      : null;

  try {
    const hit = await lookupByTitle({
      title: parsed.data.title.trim(),
      systemShortName: matchedGroup?.slug ?? parsed.data.groupSlug ?? undefined,
      region: parsed.data.region ?? undefined,
    });
    if (!hit) {
      return c.json({ error: "No ScreenScraper match for this title" }, 404);
    }

    const boxCoverUrl = hit.coverUrl ?? null;
    const cartCoverUrl = hit.media?.support2dUrl ?? null;
    const wantsCart =
      parsed.data.condition === "cart_only" || parsed.data.condition === "loose";
    const item: QuickAddLookupResultItem = {
      code: parsed.data.code,
      codeType: parsed.data.codeType,
      status: "ready",
      condition: parsed.data.condition,
      title: hit.title,
      altTitle: hit.altTitle ?? null,
      groupId: matchedGroup?.id ?? null,
      groupSlug: matchedGroup?.slug ?? parsed.data.groupSlug ?? null,
      groupName: matchedGroup?.name ?? null,
      region: parsed.data.region ?? null,
      releaseDate: hit.releaseDate ?? null,
      description: hit.description ?? null,
      genres: hit.genres ?? [],
      coverUrl: wantsCart ? (cartCoverUrl ?? boxCoverUrl) : (boxCoverUrl ?? cartCoverUrl),
      boxCoverUrl,
      cartCoverUrl,
      existingItemId: null,
      error: null,
    };
    return c.json({ item });
  } catch (err) {
    return c.json(
      { error: err instanceof Error ? err.message : "Lookup failed" },
      502,
    );
  }
});

quickAddRoutes.post("/quick-add", async (c) => {
  const body = await c.req.json().catch(() => null);
  const parsed = quickAddBatchSchema.safeParse(body);
  if (!parsed.success) {
    return c.json({ error: parsed.error.flatten() }, 400);
  }

  const allGroups = await db.select().from(groups);
  const groupById = new Map(allGroups.map((g) => [g.id, g]));
  const [gameKind] = await db.select().from(kinds).where(eq(kinds.slug, "game"));
  const fallbackKindId = gameKind?.id ?? 1;
  const ssReady = await isScreenScraperConfigured();

  const created: Array<{ id: number; title: string; catalogId: string | null }> = [];

  for (const entry of parsed.data.items) {
    const grp = groupById.get(entry.groupId);
    if (!grp) continue;

    const [inserted] = await db
      .insert(items)
      .values({
        kindId: grp.kindId ?? fallbackKindId,
        groupId: grp.id,
        title: entry.title.trim(),
        altTitle: entry.altTitle?.trim() || null,
        canonicalTitle: canonicalizeGameTitle(entry.title),
        region: entry.region ?? null,
        condition: entry.condition,
        isOwned: parsed.data.isOwned,
        isPirate: false,
        catalogId: entry.codeType === "url" ? null : normalizeCatalogId(entry.code),
      })
      .returning({
        id: items.id,
        title: items.title,
        catalogId: items.catalogId,
      });

    if (!inserted) continue;

    if (entry.description || entry.releaseDate || entry.coverUrl) {
      const localized = entry.coverUrl
        ? await localizeScrapedMedia(inserted.id, { coverUrl: entry.coverUrl })
        : { coverUrl: null };
      await db.insert(scrapedMetadata).values({
        itemId: inserted.id,
        title: entry.title.trim(),
        description: entry.description ?? null,
        releaseDate: entry.releaseDate ?? null,
        coverUrl: localized.coverUrl,
      });
    }

    if (entry.genres?.length) {
      await syncItemTags(inserted.id, normalizeTagNames(entry.genres));
    }

    if (ssReady) {
      try {
        const fullItem = await getItemOr404(inserted.id);
        if (fullItem) {
          const cachedEntry = getCachedScreenScraperEntry(entry.code);
          const ssResult = cachedEntry
            ? cachedEntry.result
            : await scrapeItemFromSources(fullItem);
          if (ssResult) {
            await saveScreenScraperResult(
              fullItem,
              ssResult,
              fullItem.scrapedMetadata ?? null,
            );
          }
        }
      } catch (err) {
        console.warn(
          `[quick-add] ScreenScraper enrich failed for #${inserted.id} (${entry.code}):`,
          err instanceof Error ? err.message : err,
        );
      }
    }

    created.push(inserted);
  }

  return c.json({ created: created.length, items: created }, 201);
});
