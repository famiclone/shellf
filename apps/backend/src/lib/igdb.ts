export interface IgdbGameResult {
  externalId: string;
  title: string;
  altTitle: string | null;
  description: string | null;
  coverUrl: string | null;
  screenshots: string[];
  genres: string[];
  developer: string | null;
  publisher: string | null;
  releaseDate: string | null;
  rating: number | null;
}

const TWITCH_TOKEN_URL = "https://id.twitch.tv/oauth2/token";
const IGDB_GAMES_URL = "https://api.igdb.com/v4/games";

const IGDB_PLATFORM_MAP: Record<string, number> = {
  nes: 18,
  famicom: 18,
  snes: 19,
  "super-nintendo": 19,
  n64: 4,
  gb: 33,
  "game-boy": 33,
  gbc: 22,
  "game-boy-color": 22,
  gba: 24,
  "game-boy-advance": 24,
  megadrive: 29,
  genesis: 29,
  ps1: 7,
  psx: 7,
  playstation: 7,
  ps2: 8,
  wii: 5,
  gamecube: 21,
  gc: 21,
};

const JAPANESE_CHAR_RE = /[\u3040-\u30ff\u3400-\u4dbf\u4e00-\u9fff]/;

let cachedToken: { token: string; clientId: string; expiresAt: number } | null = null;

export function isIgdbConfigured(): boolean {
  return Boolean(
    process.env.IGDB_CLIENT_ID?.trim() && process.env.IGDB_CLIENT_SECRET?.trim(),
  );
}

export function mapSlugToIgdbPlatformId(slug?: string | null): number | null {
  if (!slug) return null;
  return IGDB_PLATFORM_MAP[slug.trim().toLowerCase()] ?? null;
}

function escapeApicalypse(value: string): string {
  return value.replace(/\\/g, "\\\\").replace(/"/g, '\\"');
}

export function parseIgdbGame(raw: Record<string, unknown>): IgdbGameResult {
  const title = typeof raw.name === "string" ? raw.name.trim() : "";
  const altNames = Array.isArray(raw.alternative_names)
    ? (raw.alternative_names as Array<{ name?: string; comment?: string }>)
    : [];

  let altTitle: string | null = null;
  const jpByScript = altNames.find(
    (a) => typeof a.name === "string" && JAPANESE_CHAR_RE.test(a.name),
  );
  const jpByComment = altNames.find(
    (a) =>
      typeof a.name === "string" &&
      typeof a.comment === "string" &&
      /japan/i.test(a.comment) &&
      a.name.trim().toLowerCase() !== title.toLowerCase(),
  );
  altTitle = jpByScript?.name?.trim() ?? jpByComment?.name?.trim() ?? null;

  const coverObj = raw.cover as { image_id?: string } | undefined;
  const coverUrl = coverObj?.image_id
    ? `https://images.igdb.com/igdb/image/upload/t_cover_big/${coverObj.image_id}.jpg`
    : null;

  const screenshots = Array.isArray(raw.screenshots)
    ? (raw.screenshots as Array<{ image_id?: string }>)
        .map((s) =>
          s.image_id
            ? `https://images.igdb.com/igdb/image/upload/t_screenshot_big/${s.image_id}.jpg`
            : null,
        )
        .filter((u): u is string => Boolean(u))
    : [];

  const genres = Array.isArray(raw.genres)
    ? (raw.genres as Array<{ name?: string }>)
        .map((g) => g.name?.trim())
        .filter((n): n is string => Boolean(n))
    : [];

  const companies = Array.isArray(raw.involved_companies)
    ? (raw.involved_companies as Array<{
        developer?: boolean;
        publisher?: boolean;
        company?: { name?: string };
      }>)
    : [];
  const developer =
    companies.find((c) => c.developer && c.company?.name)?.company?.name?.trim() ?? null;
  const publisher =
    companies.find((c) => c.publisher && c.company?.name)?.company?.name?.trim() ?? null;

  let releaseDate: string | null = null;
  if (typeof raw.first_release_date === "number" && Number.isFinite(raw.first_release_date)) {
    releaseDate = new Date(raw.first_release_date * 1000).toISOString().slice(0, 10);
  }

  const rating =
    typeof raw.rating === "number" && Number.isFinite(raw.rating)
      ? Math.round(raw.rating) / 10
      : null;

  return {
    externalId: String(raw.id ?? ""),
    title,
    altTitle,
    description: typeof raw.summary === "string" ? raw.summary.trim() : null,
    coverUrl,
    screenshots,
    genres,
    developer,
    publisher,
    releaseDate,
    rating,
  };
}

async function getAccessToken(): Promise<{ token: string; clientId: string } | null> {
  const clientId = process.env.IGDB_CLIENT_ID?.trim();
  const clientSecret = process.env.IGDB_CLIENT_SECRET?.trim();
  if (!clientId || !clientSecret) return null;

  if (
    cachedToken &&
    cachedToken.clientId === clientId &&
    cachedToken.expiresAt > Date.now() + 60_000
  ) {
    return { token: cachedToken.token, clientId };
  }

  const url = new URL(TWITCH_TOKEN_URL);
  url.searchParams.set("client_id", clientId);
  url.searchParams.set("client_secret", clientSecret);
  url.searchParams.set("grant_type", "client_credentials");

  const res = await fetch(url.toString(), { method: "POST" });
  if (!res.ok) return null;

  const data = (await res.json()) as { access_token?: string; expires_in?: number };
  if (!data.access_token) return null;

  cachedToken = {
    token: data.access_token,
    clientId,
    expiresAt: Date.now() + (data.expires_in ?? 3600) * 1000,
  };
  return { token: cachedToken.token, clientId };
}

export async function lookupIgdbByTitle(opts: {
  title: string;
  groupSlug?: string | null;
}): Promise<IgdbGameResult | null> {
  const title = opts.title.trim();
  if (!title) return null;

  const auth = await getAccessToken();
  if (!auth) return null;

  const platformId = mapSlugToIgdbPlatformId(opts.groupSlug);
  const whereClause = platformId ? `where platforms = (${platformId});` : "";
  const query = [
    `search "${escapeApicalypse(title)}";`,
    `fields name,summary,first_release_date,rating,cover.image_id,screenshots.image_id,genres.name,alternative_names.name,alternative_names.comment,involved_companies.developer,involved_companies.publisher,involved_companies.company.name;`,
    whereClause,
    "limit 5;",
  ]
    .filter(Boolean)
    .join(" ");

  const res = await fetch(IGDB_GAMES_URL, {
    method: "POST",
    headers: {
      "Client-ID": auth.clientId,
      Authorization: `Bearer ${auth.token}`,
      "Content-Type": "text/plain",
    },
    body: query,
  });
  if (!res.ok) return null;

  const rows = (await res.json()) as Array<Record<string, unknown>>;
  if (!Array.isArray(rows) || rows.length === 0) return null;

  const lower = title.toLowerCase();
  const exact = rows.find(
    (r) => typeof r.name === "string" && r.name.trim().toLowerCase() === lower,
  );
  return parseIgdbGame(exact ?? rows[0]!);
}
