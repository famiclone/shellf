export interface FamiWikiGameResult {
  title: string;
  japaneseName: string | null;
  altName: string | null;
  codes: string[];
  developer: string | null;
  publisher: string | null;
  releaseDate: string | null;
  boxArtFile: string | null;
  cartridgeFile: string | null;
  coverUrl: string | null;
  cartridgeUrl: string | null;
  description: string | null;
  pageTitle: string;
}

const FAMIWIKI_API = "https://famiwiki.net/w/api.php";

function expandFlagTemplate(raw: string, opts?: FamiWikiLookupOptions): string {
  return raw.replace(/\{\{flag\|([^}]+)\}\}/gi, (_match, body: string) => {
    const parts = body.split("|").map((p) => p.trim()).filter(Boolean);
    const pairs: Array<{ region: string; value: string }> = [];
    for (let i = 0; i + 1 < parts.length; i += 2) {
      pairs.push({ region: parts[i]!.toLowerCase(), value: parts[i + 1]! });
    }
    if (pairs.length === 0) return parts[0] ?? "";

    const preferredRegions =
      opts?.groupSlug === "nes" || opts?.region === "NTSC-U"
        ? ["usa", "us", "north america", "na"]
        : opts?.region === "PAL"
          ? ["europe", "eur", "eu", "uk", "pal"]
          : ["japan", "jpn", "jp"];

    const preferred = pairs.find((p) =>
      preferredRegions.some((r) => p.region === r || p.region.includes(r)),
    );
    return (preferred ?? pairs[0]!).value;
  });
}

function stripWikiMarkup(raw: string, opts?: FamiWikiLookupOptions): string {
  return expandFlagTemplate(raw, opts)
    .replace(/\{\{[^}]+\}\}/g, "")
    .replace(/'''+/g, "")
    .replace(/''/g, "")
    .replace(/\[\[(?:[^|\]]*\|)?([^\]]+)\]\]/g, "$1")
    .replace(/<br\s*\/?>/gi, " ")
    .replace(/&nbsp;/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function getInfoboxField(wikitext: string, fieldName: string): string | null {
  const re = new RegExp(`\\|\\s*${fieldName}\\s*=\\s*([^\\n|]+(?:\\|[^\\n]+)*)`, "i");
  const m = wikitext.match(re);
  if (!m?.[1]) return null;
  const line = m[1].split("\n")[0]?.trim() ?? "";
  return line || null;
}

export function extractInfoboxCodes(wikitext: string): string[] {
  const raw = getInfoboxField(wikitext, "product-code");
  if (!raw) return [];
  const matches =
    raw.match(/\b(?:[A-Z0-9]{2,5}-[A-Z0-9]{1,6}(?:-[A-Z0-9]{1,4})?|RC\d{3,4}[A-Z]?)\b/gi) ??
    [];
  return Array.from(new Set(matches.map((c) => c.toUpperCase())));
}

export interface FamiWikiLookupOptions {
  region?: string | null;
  groupSlug?: string | null;
}

function scoreAssetFile(
  fileName: string,
  targetCode?: string | null,
  opts?: FamiWikiLookupOptions,
): number {
  const upper = fileName.toUpperCase();
  const code = (targetCode ?? "").toUpperCase();
  const isFdsCode = code.startsWith("FMC-");
  const wantsFamicom =
    !isFdsCode &&
    (opts?.groupSlug === "famicom" ||
      opts?.region === "NTSC-J" ||
      code.startsWith("HVC-") ||
      /^RC\d{3,4}/.test(code));
  const isNesCode =
    !wantsFamicom &&
    !isFdsCode &&
    (code.startsWith("NES-") || opts?.groupSlug === "nes" || opts?.region === "NTSC-U");

  let score = 0;
  if (wantsFamicom) {
    if (/\bJPN\b.*\bFC\b|\bFC\b.*\bJPN\b/.test(upper)) score += 100;
    else if (/\bFC\b/.test(upper)) score += 70;
    if (/\bJPN\b|\bJP\b/.test(upper)) score += 30;
    if (/\bFDS\b/.test(upper)) score -= 40;
    if (/\bUSA\b|\bEUR\b|\bPAL\b|\bNES\b/.test(upper)) score -= 50;
  } else if (isFdsCode) {
    if (/\bFDS\b/.test(upper)) score += 100;
    if (/\bJPN\b|\bJP\b/.test(upper)) score += 30;
  } else if (isNesCode) {
    if (/\bUSA\b.*\bNES\b|\bNES\b.*\bUSA\b/.test(upper)) score += 100;
    else if (/\bNES\b/.test(upper)) score += 70;
    if (/\bJPN\b|\bFC\b|\bFDS\b/.test(upper)) score -= 50;
  } else {
    if (/\bJPN\b|\bFC\b/.test(upper)) score += 10;
  }
  if (/NEWSEAL|REPRINT/i.test(upper)) score -= 20;
  return score;
}

function pickBestAssetFile(
  wikitext: string,
  kindPattern: RegExp,
  targetCode?: string | null,
  opts?: FamiWikiLookupOptions,
): string | null {
  const all = Array.from(
    new Set(
      (wikitext.match(/\[\[File:[^\]|]+\.(?:png|jpg|jpeg|webp)/gi) ?? []).map((m) =>
        m.replace(/^\[\[/, "").trim(),
      ),
    ),
  ).filter((f) => kindPattern.test(f));

  if (all.length === 0) return null;
  all.sort((a, b) => scoreAssetFile(b, targetCode, opts) - scoreAssetFile(a, targetCode, opts));
  return all[0] ?? null;
}

export function parseFamiWikiInfobox(
  wikitext: string,
  targetCode?: string | null,
  opts?: FamiWikiLookupOptions,
): Omit<FamiWikiGameResult, "coverUrl" | "cartridgeUrl" | "description" | "pageTitle"> {
  const rawTitle =
    getInfoboxField(wikitext, "title") ?? getInfoboxField(wikitext, "name");
  const rawJp = getInfoboxField(wikitext, "japanese-name");
  const rawAlt = getInfoboxField(wikitext, "alt-name");
  const rawDev = getInfoboxField(wikitext, "developer");
  const rawPub = getInfoboxField(wikitext, "publisher");
  const rawRel = getInfoboxField(wikitext, "release");

  let releaseDate: string | null = null;
  if (rawRel) {
    const flagMatch = rawRel.match(/\{\{flag\|[^}]+\}\}/i);
    releaseDate = flagMatch
      ? stripWikiMarkup(flagMatch[0], opts)
      : stripWikiMarkup(rawRel, opts);
  }

  const effectiveCode = targetCode ?? extractInfoboxCodes(wikitext)[0] ?? null;
  const boxArtFile = pickBestAssetFile(wikitext, /(?:Box Art|Cover)/i, effectiveCode, opts);
  const cartridgeFile = pickBestAssetFile(
    wikitext,
    /(?:Cartridge|\bCart\b|Cassette)/i,
    effectiveCode,
    opts,
  );

  return {
    title: rawTitle ? stripWikiMarkup(rawTitle, opts) : "",
    japaneseName: rawJp ? stripWikiMarkup(rawJp, opts) : null,
    altName: rawAlt ? stripWikiMarkup(rawAlt, opts) : null,
    codes: extractInfoboxCodes(wikitext),
    developer: rawDev ? stripWikiMarkup(rawDev, opts) : null,
    publisher: rawPub ? stripWikiMarkup(rawPub, opts) : null,
    releaseDate,
    boxArtFile,
    cartridgeFile,
  };
}

async function fetchImageUrl(fileTitle: string): Promise<string | null> {
  const url = new URL(FAMIWIKI_API);
  url.searchParams.set("action", "query");
  url.searchParams.set("titles", fileTitle);
  url.searchParams.set("prop", "imageinfo");
  url.searchParams.set("iiprop", "url");
  url.searchParams.set("format", "json");

  const res = await fetch(url.toString(), {
    headers: { "User-Agent": "Shellf/0.1 (self-hosted retro catalog)" },
  });
  if (!res.ok) return null;
  const data = (await res.json()) as {
    query?: { pages?: Record<string, { imageinfo?: Array<{ url?: string }> }> };
  };
  const pages = Object.values(data.query?.pages ?? {});
  return pages[0]?.imageinfo?.[0]?.url ?? null;
}

const SOFTWARE_LIST_TITLE = "List of Family Computer software";
const SOFTWARE_LIST_TTL_MS = 60 * 60 * 1000;
let cachedSoftwareList: { wikitext: string; expiresAt: number } | null = null;

export function parseFamiWikiSoftwareListRow(
  listWikitext: string,
  code: string,
): FamiWikiGameResult | null {
  const normalizedCode = code.trim().toUpperCase();
  const codeRe = new RegExp(`\\b${normalizedCode.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b`, "i");
  const rows = listWikitext.split(/\n\|-/);

  for (const row of rows) {
    if (!codeRe.test(row)) continue;
    const cells = row
      .split(/\|\|/)
      .map((c) => c.replace(/^\s*\|\s*/, "").trim());
    if (cells.length < 6) continue;
    const rawTitle = stripWikiMarkup(cells[0] ?? "");
    const rawAlt = stripWikiMarkup(cells[1] ?? "");
    const dev = stripWikiMarkup(cells[2] ?? "") || null;
    const pub = stripWikiMarkup(cells[3] ?? "") || null;
    const rel = stripWikiMarkup(cells[4] ?? "") || null;
    if (!rawTitle) continue;
    return {
      title: rawTitle,
      japaneseName: null,
      altName: rawAlt && rawAlt !== "---" && rawAlt !== rawTitle ? rawAlt : null,
      codes: [normalizedCode],
      developer: dev && dev !== "---" ? dev : null,
      publisher: pub && pub !== "---" ? pub : null,
      releaseDate: rel && rel !== "---" ? rel : null,
      boxArtFile: null,
      cartridgeFile: null,
      coverUrl: null,
      cartridgeUrl: null,
      description: null,
      pageTitle: SOFTWARE_LIST_TITLE,
    };
  }
  return null;
}

async function fetchSoftwareListWikitext(): Promise<string | null> {
  if (cachedSoftwareList && cachedSoftwareList.expiresAt > Date.now()) {
    return cachedSoftwareList.wikitext;
  }
  const pageUrl = new URL(FAMIWIKI_API);
  pageUrl.searchParams.set("action", "query");
  pageUrl.searchParams.set("titles", SOFTWARE_LIST_TITLE);
  pageUrl.searchParams.set("prop", "revisions");
  pageUrl.searchParams.set("rvprop", "content");
  pageUrl.searchParams.set("rvslots", "main");
  pageUrl.searchParams.set("format", "json");

  const res = await fetch(pageUrl.toString(), {
    headers: { "User-Agent": "Shellf/0.1 (self-hosted retro catalog)" },
  });
  if (!res.ok) return null;
  const data = (await res.json()) as {
    query?: {
      pages?: Record<
        string,
        { revisions?: Array<{ slots?: { main?: { "*"?: string } } }> }
      >;
    };
  };
  const page = Object.values(data.query?.pages ?? {})[0];
  const wikitext = page?.revisions?.[0]?.slots?.main?.["*"] ?? null;
  if (wikitext) {
    cachedSoftwareList = {
      wikitext,
      expiresAt: Date.now() + SOFTWARE_LIST_TTL_MS,
    };
  }
  return wikitext;
}

export async function lookupFamiWikiByCode(
  code: string,
  opts?: FamiWikiLookupOptions,
): Promise<FamiWikiGameResult | null> {
  const normalizedCode = code.trim().toUpperCase();
  if (!normalizedCode) return null;

  const searchUrl = new URL(FAMIWIKI_API);
  searchUrl.searchParams.set("action", "query");
  searchUrl.searchParams.set("list", "search");
  searchUrl.searchParams.set("srsearch", `"${normalizedCode}"`);
  searchUrl.searchParams.set("srwhat", "text");
  searchUrl.searchParams.set("srlimit", "8");
  searchUrl.searchParams.set("format", "json");

  const searchRes = await fetch(searchUrl.toString(), {
    headers: { "User-Agent": "Shellf/0.1 (self-hosted retro catalog)" },
  });
  if (!searchRes.ok) return null;

  const searchData = (await searchRes.json()) as {
    query?: { search?: Array<{ title: string }> };
  };
  const allTitles = (searchData.query?.search ?? []).map((s) => s.title);
  const candidateTitles = allTitles.filter((t) => !/^List of\b/i.test(t));

  if (candidateTitles.length > 0) {
    const pageUrl = new URL(FAMIWIKI_API);
    pageUrl.searchParams.set("action", "query");
    pageUrl.searchParams.set("titles", candidateTitles.join("|"));
    pageUrl.searchParams.set("prop", "revisions|extracts");
    pageUrl.searchParams.set("exintro", "1");
    pageUrl.searchParams.set("explaintext", "1");
    pageUrl.searchParams.set("rvprop", "content");
    pageUrl.searchParams.set("rvslots", "main");
    pageUrl.searchParams.set("format", "json");

    const pageRes = await fetch(pageUrl.toString(), {
      headers: { "User-Agent": "Shellf/0.1 (self-hosted retro catalog)" },
    });
    if (pageRes.ok) {
      const pageData = (await pageRes.json()) as {
        query?: {
          pages?: Record<
            string,
            {
              title?: string;
              extract?: string;
              revisions?: Array<{ slots?: { main?: { "*"?: string } } }>;
            }
          >;
        };
      };

      const pages = Object.values(pageData.query?.pages ?? {});
      for (const page of pages) {
        const wikitext = page.revisions?.[0]?.slots?.main?.["*"];
        if (!wikitext) continue;
        const parsed = parseFamiWikiInfobox(wikitext, normalizedCode, opts);
        if (!parsed.codes.includes(normalizedCode)) continue;

        const [boxUrl, cartUrl] = await Promise.all([
          parsed.boxArtFile ? fetchImageUrl(parsed.boxArtFile) : Promise.resolve(null),
          parsed.cartridgeFile ? fetchImageUrl(parsed.cartridgeFile) : Promise.resolve(null),
        ]);
        const description = page.extract?.trim() || null;
        return {
          ...parsed,
          title: parsed.title || page.title || normalizedCode,
          coverUrl: boxUrl ?? cartUrl,
          cartridgeUrl: cartUrl ?? boxUrl,
          description,
          pageTitle: page.title ?? parsed.title,
        };
      }
    }
  }

  // Fallback: check the master "List of Family Computer software" table (e.g. CAP-DW)
  const listWikitext = await fetchSoftwareListWikitext();
  if (listWikitext) {
    return parseFamiWikiSoftwareListRow(listWikitext, normalizedCode);
  }

  return null;
}

export async function lookupFamiWikiByTitle(
  pageTitle: string,
  opts?: FamiWikiLookupOptions,
): Promise<FamiWikiGameResult | null> {
  const normalizedTitle = pageTitle.replace(/_/g, " ").trim();
  if (!normalizedTitle) return null;

  const pageUrl = new URL(FAMIWIKI_API);
  pageUrl.searchParams.set("action", "query");
  pageUrl.searchParams.set("titles", normalizedTitle);
  pageUrl.searchParams.set("redirects", "1");
  pageUrl.searchParams.set("prop", "revisions|extracts");
  pageUrl.searchParams.set("exintro", "1");
  pageUrl.searchParams.set("explaintext", "1");
  pageUrl.searchParams.set("rvprop", "content");
  pageUrl.searchParams.set("rvslots", "main");
  pageUrl.searchParams.set("format", "json");

  const pageRes = await fetch(pageUrl.toString(), {
    headers: { "User-Agent": "Shellf/0.1 (self-hosted retro catalog)" },
  });
  if (!pageRes.ok) return null;

  const pageData = (await pageRes.json()) as {
    query?: {
      pages?: Record<
        string,
        {
          missing?: string;
          title?: string;
          extract?: string;
          revisions?: Array<{ slots?: { main?: { "*"?: string } } }>;
        }
      >;
    };
  };

  const page = Object.values(pageData.query?.pages ?? {})[0];
  if (!page || "missing" in page) return null;
  const wikitext = page.revisions?.[0]?.slots?.main?.["*"];
  if (!wikitext) return null;

  const parsed = parseFamiWikiInfobox(wikitext, null, opts);
  const wantsFamicom =
    opts?.groupSlug === "famicom" || opts?.region === "NTSC-J";
  const orderedCodes = wantsFamicom
    ? [...parsed.codes].sort((a, b) => {
        const aIsNes = /^NES-/i.test(a) ? 1 : 0;
        const bIsNes = /^NES-/i.test(b) ? 1 : 0;
        return aIsNes - bIsNes;
      })
    : parsed.codes;
  const [boxUrl, cartUrl] = await Promise.all([
    parsed.boxArtFile ? fetchImageUrl(parsed.boxArtFile) : Promise.resolve(null),
    parsed.cartridgeFile ? fetchImageUrl(parsed.cartridgeFile) : Promise.resolve(null),
  ]);
  const description = page.extract?.trim() || null;

  return {
    ...parsed,
    codes: orderedCodes,
    title: parsed.title || page.title || normalizedTitle,
    coverUrl: boxUrl ?? cartUrl,
    cartridgeUrl: cartUrl ?? boxUrl,
    description,
    pageTitle: page.title ?? (parsed.title || normalizedTitle),
  };
}
