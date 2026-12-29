import type { ScrapedMedia } from "@shellf/shared";
import { lookupFamiWikiByCode, lookupFamiWikiByTitle } from "./famiwiki";
import { isWiiCode, lookupGameTdbByCode } from "./gametdb";
import { isGbHwDbCode, lookupGbHwDbByCode } from "./gbhwdb";
import { isIgdbConfigured, lookupIgdbByTitle } from "./igdb";
import { isPlayStationCode, lookupPlayStationByCode } from "./psx-gamedb";
import type { ScreenScraperResult } from "./screenscraper";
import {
  isSuperFamicomCode,
  lookupSuperFamicomByCode,
} from "./superfamicom";

export interface EnrichableItem {
  id: number;
  title: string;
  altTitle?: string | null;
  catalogId?: string | null;
  region?: string | null;
  condition?: string | null;
  group?: { slug?: string | null } | null;
  scrapedMetadata?: {
    source?: string | null;
    externalId?: string | null;
    title?: string | null;
    description?: string | null;
    coverUrl?: string | null;
    developer?: string | null;
    publisher?: string | null;
    releaseDate?: string | null;
    players?: string | null;
    rating?: number | null;
    media?: ScrapedMedia | null;
  } | null;
}

export interface MergedMetadataResult {
  source: "screenscraper" | "igdb" | "famiwiki";
  externalId: string;
  title: string | null;
  altTitle: string | null;
  description: string | null;
  coverUrl: string | null;
  developer: string | null;
  publisher: string | null;
  releaseDate: string | null;
  players: string | null;
  rating: number | null;
  genres: string[];
  media: ScrapedMedia;
  detectedRegion: ScreenScraperResult["detectedRegion"];
  rawPayload: Record<string, unknown>;
}

/**
 * Waterfall merge: ScreenScraper -> IGDB -> FamiWiki -> existing DB metadata.
 * Respects physical copy condition (`cart_only`/`loose` prefer cartridge art).
 */
export async function enrichMetadataWithFallbacks(
  item: EnrichableItem,
  ssResult: ScreenScraperResult | null | undefined,
): Promise<MergedMetadataResult | null> {
  const existing = item.scrapedMetadata ?? null;
  const wantsCartArt =
    item.condition === "cart_only" || item.condition === "loose";
  const isFamicomOrNes =
    item.group?.slug === "famicom" || item.group?.slug === "nes";

  const hasDescription = Boolean(ssResult?.description || existing?.description);
  const hasAltTitle = Boolean(ssResult?.altTitle || item.altTitle);
  const hasBoxArt = Boolean(
    ssResult?.media?.box2dUrl || ssResult?.coverUrl || existing?.media?.box2dUrl,
  );
  const hasCartArt = Boolean(
    ssResult?.media?.support2dUrl || existing?.media?.support2dUrl,
  );
  const hasDeveloper = Boolean(ssResult?.developer || existing?.developer);
  const hasPublisher = Boolean(ssResult?.publisher || existing?.publisher);
  const hasReleaseDate = Boolean(ssResult?.releaseDate || existing?.releaseDate);

  const needsIgdb =
    isIgdbConfigured() &&
    (!ssResult ||
      !hasDescription ||
      !hasAltTitle ||
      !hasBoxArt ||
      !hasDeveloper ||
      !hasPublisher ||
      !hasReleaseDate);

  const igdbHit = needsIgdb
    ? await lookupIgdbByTitle({
        title: ssResult?.title ?? item.title,
        groupSlug: item.group?.slug,
      }).catch((err) => {
        console.warn(
          "[metadata-enricher] IGDB failed:",
          err instanceof Error ? err.message : err,
        );
        return null;
      })
    : null;

  const stillMissingDescription = Boolean(
    !hasDescription && !igdbHit?.description,
  );
  const stillMissingAltTitle = Boolean(!hasAltTitle && !igdbHit?.altTitle);
  const stillMissingBoxArt = Boolean(!hasBoxArt && !igdbHit?.coverUrl);
  const stillMissingCartArt = wantsCartArt && !hasCartArt;
  const stillMissingAnyMeta =
    stillMissingDescription ||
    stillMissingAltTitle ||
    stillMissingBoxArt ||
    stillMissingCartArt ||
    (!hasDeveloper && !igdbHit?.developer) ||
    (!hasPublisher && !igdbHit?.publisher) ||
    (!hasReleaseDate && !igdbHit?.releaseDate);

  const shouldTryFamiWiki =
    Boolean(item.catalogId || isFamicomOrNes) &&
    ((!ssResult && !igdbHit) || stillMissingAnyMeta);

  const wikiOpts = { region: item.region, groupSlug: item.group?.slug };
  const hasMismatchedNesCode =
    (isFamicomOrNes && item.group?.slug === "famicom" || item.region === "NTSC-J") &&
    Boolean(item.catalogId?.toUpperCase().startsWith("NES-"));
  const wikiHit = shouldTryFamiWiki
    ? item.catalogId && !hasMismatchedNesCode
      ? await lookupFamiWikiByCode(item.catalogId, wikiOpts).catch((err) => {
          console.warn(
            "[metadata-enricher] FamiWiki by code failed:",
            err instanceof Error ? err.message : err,
          );
          return null;
        })
      : await lookupFamiWikiByTitle(item.title, wikiOpts).catch((err) => {
          console.warn(
            "[metadata-enricher] FamiWiki by title failed:",
            err instanceof Error ? err.message : err,
          );
          return null;
        })
    : null;

  const shouldTrySfc =
    Boolean(item.catalogId) &&
    (isSuperFamicomCode(item.catalogId!) || item.group?.slug === "snes") &&
    ((!ssResult && !igdbHit) || stillMissingAnyMeta);

  const sfcHit = shouldTrySfc
    ? await lookupSuperFamicomByCode(item.catalogId!).catch((err) => {
        console.warn(
          "[metadata-enricher] SuperFamicom failed:",
          err instanceof Error ? err.message : err,
        );
        return null;
      })
    : null;

  const shouldTryGb =
    Boolean(item.catalogId) &&
    (isGbHwDbCode(item.catalogId!) ||
      item.group?.slug === "gb" ||
      item.group?.slug === "gbc" ||
      item.group?.slug === "gba") &&
    ((!ssResult && !igdbHit) || stillMissingCartArt || stillMissingAnyMeta);

  const gbHit = shouldTryGb
    ? await lookupGbHwDbByCode(item.catalogId!).catch((err) => {
        console.warn(
          "[metadata-enricher] GBHWDB failed:",
          err instanceof Error ? err.message : err,
        );
        return null;
      })
    : null;

  const shouldTryPs =
    Boolean(item.catalogId) &&
    (isPlayStationCode(item.catalogId!) ||
      item.group?.slug === "psx" ||
      item.group?.slug === "ps1" ||
      item.group?.slug === "ps2") &&
    ((!ssResult && !igdbHit) || stillMissingAnyMeta);

  const psHit = shouldTryPs
    ? await lookupPlayStationByCode(item.catalogId!, item.group?.slug).catch(
        (err) => {
          console.warn(
            "[metadata-enricher] GameDB-PSX/PS2 failed:",
            err instanceof Error ? err.message : err,
          );
          return null;
        },
      )
    : null;

  const shouldTryWii =
    Boolean(item.catalogId) &&
    (isWiiCode(item.catalogId!) || item.group?.slug === "wii") &&
    ((!ssResult && !igdbHit) || stillMissingAnyMeta);

  const wiiHit = shouldTryWii
    ? await lookupGameTdbByCode(item.catalogId!).catch((err) => {
        console.warn(
          "[metadata-enricher] GameTDB failed:",
          err instanceof Error ? err.message : err,
        );
        return null;
      })
    : null;

  if (!ssResult && !igdbHit && !wikiHit && !sfcHit && !gbHit && !psHit && !wiiHit) {
    return null;
  }

  const mergedMedia: ScrapedMedia = {
    box2dUrl:
      ssResult?.media?.box2dUrl ??
      ssResult?.coverUrl ??
      igdbHit?.coverUrl ??
      wikiHit?.coverUrl ??
      wiiHit?.coverUrl ??
      existing?.media?.box2dUrl ??
      null,
    support2dUrl:
      ssResult?.media?.support2dUrl ??
      wikiHit?.cartridgeUrl ??
      wiiHit?.discUrl ??
      gbHit?.cartridgeUrl ??
      existing?.media?.support2dUrl ??
      null,
    marqueeUrl:
      ssResult?.media?.marqueeUrl ?? existing?.media?.marqueeUrl ?? null,
    screenshotUrl:
      ssResult?.media?.screenshotUrl ??
      igdbHit?.screenshots[0] ??
      sfcHit?.screenshotUrl ??
      existing?.media?.screenshotUrl ??
      null,
    titleScreenUrl:
      ssResult?.media?.titleScreenUrl ??
      existing?.media?.titleScreenUrl ??
      null,
  };

  const coverUrl = wantsCartArt
    ? (mergedMedia.support2dUrl ?? existing?.coverUrl ?? mergedMedia.box2dUrl ?? null)
    : (mergedMedia.box2dUrl ?? existing?.coverUrl ?? mergedMedia.support2dUrl ?? null);

  const source: MergedMetadataResult["source"] = ssResult
    ? "screenscraper"
    : igdbHit
      ? "igdb"
      : "famiwiki";

  const externalId =
    ssResult?.externalId ??
    igdbHit?.externalId ??
    existing?.externalId ??
    (sfcHit
      ? `superfamicom:${item.catalogId}`
      : `famiwiki:${wikiHit?.pageTitle ?? item.catalogId ?? item.id}`);

  return {
    source,
    externalId,
    title:
      ssResult?.title ??
      igdbHit?.title ??
      wikiHit?.title ??
      sfcHit?.title ??
      gbHit?.title ??
      psHit?.title ??
      wiiHit?.title ??
      existing?.title ??
      item.title,
    altTitle:
      ssResult?.altTitle ??
      igdbHit?.altTitle ??
      wikiHit?.japaneseName ??
      sfcHit?.japaneseName ??
      wiiHit?.japaneseName ??
      item.altTitle ??
      null,
    description:
      ssResult?.description ??
      igdbHit?.description ??
      wikiHit?.description ??
      wiiHit?.description ??
      sfcHit?.description ??
      existing?.description ??
      null,
    coverUrl,
    developer:
      ssResult?.developer ??
      igdbHit?.developer ??
      wikiHit?.developer ??
      psHit?.developer ??
      existing?.developer ??
      null,
    publisher:
      ssResult?.publisher ??
      igdbHit?.publisher ??
      wikiHit?.publisher ??
      sfcHit?.publisher ??
      psHit?.publisher ??
      existing?.publisher ??
      null,
    releaseDate:
      ssResult?.releaseDate ??
      igdbHit?.releaseDate ??
      wikiHit?.releaseDate ??
      sfcHit?.releaseDate ??
      psHit?.releaseDate ??
      gbHit?.year ??
      existing?.releaseDate ??
      null,
    players: ssResult?.players ?? existing?.players ?? null,
    rating: ssResult?.rating ?? igdbHit?.rating ?? existing?.rating ?? null,
    genres: ssResult?.genres?.length
      ? ssResult.genres
      : igdbHit?.genres?.length
        ? igdbHit.genres
        : sfcHit?.genres?.length
          ? sfcHit.genres
          : (psHit?.genres ?? []),
    media: mergedMedia,
    detectedRegion: ssResult?.detectedRegion ?? null,
    rawPayload: ssResult?.rawPayload ?? {},
  };
}
