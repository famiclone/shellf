import { afterEach, beforeEach, describe, expect, it } from "bun:test";
import type { SsMedia } from "../screenscraper";

process.env.DATABASE_URL = ":memory:";

const { runMigrations } = await import("../../db");
const {
  REGION_PRIORITY_CHAIN,
  lookupByHash,
  parseJeuToResult,
  pickBestSearchMatch,
  regionToSsSearchCode,
  selectRegionalMedia,
} = await import("../screenscraper");

runMigrations();

describe("ScreenScraper regional media selector & metadata parser", () => {
  const mixedMedias: SsMedia[] = [
    { type: "box-2D", region: "us", url: "https://cdn.ss/box-us.png" },
    { type: "box-2D", region: "eu", url: "https://cdn.ss/box-eu.png" },
    { type: "box-2D", region: "jp", url: "https://cdn.ss/box-jp.png" },
    { type: "support-2D", region: "us", url: "https://cdn.ss/cart-us.png" },
    { type: "support-2D", region: "jp", url: "https://cdn.ss/cart-jp.png" },
    { type: "wheel", region: "us", url: "https://cdn.ss/wheel-us.png" },
    { type: "screenmarquee", region: "jp", url: "https://cdn.ss/marquee-jp.png" },
    { type: "ss", region: "us", url: "https://cdn.ss/ss-us.png" },
    { type: "ss", region: "jp", url: "https://cdn.ss/ss-jp.png" },
  ];

  it("defines exact regional priority chains from the spec", () => {
    expect(REGION_PRIORITY_CHAIN["NTSC-J"]).toEqual([
      "jp",
      "asi",
      "wor",
      "us",
      "eu",
      "ss",
    ]);
    expect(REGION_PRIORITY_CHAIN["NTSC-U"]).toEqual([
      "us",
      "wor",
      "eu",
      "jp",
      "ss",
    ]);
    expect(REGION_PRIORITY_CHAIN.PAL).toEqual([
      "eu",
      "uk",
      "de",
      "fr",
      "wor",
      "us",
      "jp",
      "ss",
    ]);
    expect(REGION_PRIORITY_CHAIN.OTHER).toEqual([
      "wor",
      "us",
      "eu",
      "jp",
      "ss",
    ]);
  });

  it("selects region='jp' box-2D, support-2D, marquee, and screenshot over region='us' for NTSC-J", () => {
    expect(selectRegionalMedia(mixedMedias, ["box-2D"], "NTSC-J")).toBe(
      "https://cdn.ss/box-jp.png",
    );
    expect(selectRegionalMedia(mixedMedias, ["support-2D"], "NTSC-J")).toBe(
      "https://cdn.ss/cart-jp.png",
    );
    expect(
      selectRegionalMedia(mixedMedias, ["screenmarquee", "wheel"], "NTSC-J"),
    ).toBe("https://cdn.ss/marquee-jp.png");
    expect(selectRegionalMedia(mixedMedias, ["ss"], "NTSC-J")).toBe(
      "https://cdn.ss/ss-jp.png",
    );
  });

  it("gracefully falls back along ['jp', 'asi', 'wor', 'us', 'eu', 'ss'] when jp asset is missing", () => {
    const withoutJp: SsMedia[] = [
      { type: "box-2D", region: "eu", url: "https://cdn.ss/box-eu.png" },
      { type: "box-2D", region: "us", url: "https://cdn.ss/box-us.png" },
      { type: "box-2D", region: "wor", url: "https://cdn.ss/box-wor.png" },
      { type: "box-2D", region: "asi", url: "https://cdn.ss/box-asi.png" },
    ];
    expect(selectRegionalMedia(withoutJp, ["box-2D"], "NTSC-J")).toBe(
      "https://cdn.ss/box-asi.png",
    );

    const withoutJpOrAsi = withoutJp.filter((m) => m.region !== "asi");
    expect(selectRegionalMedia(withoutJpOrAsi, ["box-2D"], "NTSC-J")).toBe(
      "https://cdn.ss/box-wor.png",
    );

    const onlyUsAndEu = withoutJpOrAsi.filter((m) => m.region !== "wor");
    expect(selectRegionalMedia(onlyUsAndEu, ["box-2D"], "NTSC-J")).toBe(
      "https://cdn.ss/box-us.png",
    );
  });

  it("selects PAL regional fallbacks (eu -> uk -> de -> fr -> wor -> us -> jp)", () => {
    const palMedias: SsMedia[] = [
      { type: "box-2D", region: "us", url: "https://cdn.ss/box-us.png" },
      { type: "box-2D", region: "de", url: "https://cdn.ss/box-de.png" },
      { type: "box-2D", region: "uk", url: "https://cdn.ss/box-uk.png" },
    ];
    expect(selectRegionalMedia(palMedias, ["box-2D"], "PAL")).toBe(
      "https://cdn.ss/box-uk.png",
    );
  });

  it("decouples cover fetching from condition and extracts rich catalog metadata", () => {
    const jeu = {
      id: "1234",
      noms: [
        { region: "us", text: "Castlevania III: Dracula's Curse" },
        { region: "jp", text: "Akumajou Densetsu" },
      ],
      synopsis: [{ langue: "en", text: "Trevor Belmont battles Dracula." }],
      developpeur: { id: "10", text: "Konami" },
      editeur: { id: "10", text: "Konami" },
      dates: [
        { region: "us", text: "1990-09-01" },
        { region: "jp", text: "1989-12-22" },
      ],
      joueurs: { text: "1" },
      note: { text: "18" },
      genres: [{ noms: [{ langue: "en", text: "Platformer" }] }],
      medias: mixedMedias,
    };

    const res = parseJeuToResult(jeu, {
      region: "NTSC-J",
      romRegions: ["us", "jp"],
    });

    expect(res.coverUrl).toBe("https://cdn.ss/box-jp.png");
    expect(res.media.box2dUrl).toBe("https://cdn.ss/box-jp.png");
    expect(res.media.support2dUrl).toBe("https://cdn.ss/cart-jp.png");
    expect(res.media.marqueeUrl).toBe("https://cdn.ss/marquee-jp.png");
    expect(res.media.screenshotUrl).toBe("https://cdn.ss/ss-jp.png");
    expect(res.title).toBe("Akumajou Densetsu");
    expect(res.developer).toBe("Konami");
    expect(res.publisher).toBe("Konami");
    expect(res.releaseDate).toBe("1989-12-22");
    expect(res.year).toBe(1989);
    expect(res.players).toBe("1");
    expect(res.rating).toBe(9);
    expect(res.genres).toEqual(["Platformer"]);
  });

  it("maps catalog regions to ScreenScraper search codes", () => {
    expect(regionToSsSearchCode("NTSC-J")).toBe("jp");
    expect(regionToSsSearchCode("NTSC-U")).toBe("us");
    expect(regionToSsSearchCode("PAL")).toBe("eu");
    expect(regionToSsSearchCode("OTHER")).toBeNull();
    expect(regionToSsSearchCode(null)).toBeNull();
  });
});

describe("ScreenScraper hash-first lookup with clean-name fallback", () => {
  const origFetch = globalThis.fetch;
  const origDevId = process.env.SCREENSCRAPER_DEV_ID;
  const origDevPass = process.env.SCREENSCRAPER_DEV_PASSWORD;

  beforeEach(() => {
    process.env.SCREENSCRAPER_DEV_ID = "test-dev";
    process.env.SCREENSCRAPER_DEV_PASSWORD = "test-password";
  });

  afterEach(() => {
    globalThis.fetch = origFetch;
    if (origDevId === undefined) delete process.env.SCREENSCRAPER_DEV_ID;
    else process.env.SCREENSCRAPER_DEV_ID = origDevId;
    if (origDevPass === undefined) delete process.env.SCREENSCRAPER_DEV_PASSWORD;
    else process.env.SCREENSCRAPER_DEV_PASSWORD = origDevPass;
  });

  it("queries jeuInfos.php by hash+systemeid first, then falls back to jeuRecherche.php with stripped No-Intro tags", async () => {
    const requestedUrls: URL[] = [];

    globalThis.fetch = (async (input: string | URL | Request) => {
      const url = new URL(typeof input === "string" ? input : input.toString());
      requestedUrls.push(url);

      if (url.pathname.endsWith("/jeuInfos.php") && !url.searchParams.has("gameid")) {
        return new Response(
          JSON.stringify({
            response: { erreur: "Erreur : Rom / Iso / Dossier non trouvée !" },
          }),
          { status: 200 },
        );
      }

      if (url.pathname.endsWith("/jeuRecherche.php")) {
        return new Response(
          JSON.stringify({
            response: {
              jeux: [
                {
                  id: "777",
                  systeme: { id: "3" },
                  noms: [{ region: "jp", text: "Contra" }],
                  medias: [
                    {
                      type: "box-2D",
                      region: "us",
                      url: "https://cdn.ss/contra-us.png",
                    },
                    {
                      type: "box-2D",
                      region: "jp",
                      url: "https://cdn.ss/contra-jp.png",
                    },
                  ],
                },
              ],
            },
          }),
          { status: 200 },
        );
      }

      return new Response("Not found", { status: 404 });
    }) as typeof fetch;

    const result = await lookupByHash({
      crc: "deadbeef",
      md5: "0123456789abcdef0123456789abcdef",
      sha1: "0123456789abcdef0123456789abcdef01234567",
      romSize: 131088,
      romFilename: "Contra (Japan) (Rev 1) [!].nes",
      systemShortName: "famicom",
    });

    expect(requestedUrls.length).toBeGreaterThanOrEqual(3);
    // 1st call: pure hash + systemeid + romtaille (no romnom)
    expect(requestedUrls[0]!.pathname).toEndWith("/jeuInfos.php");
    expect(requestedUrls[0]!.searchParams.get("crc")).toBe("deadbeef");
    expect(requestedUrls[0]!.searchParams.get("systemeid")).toBe("3");
    expect(requestedUrls[0]!.searchParams.get("romtaille")).toBe("131088");
    expect(requestedUrls[0]!.searchParams.has("romnom")).toBe(false);

    // Final call: jeuRecherche.php with stripped No-Intro tags + region=jp
    const searchCall = requestedUrls.find((u) =>
      u.pathname.endsWith("/jeuRecherche.php"),
    );
    expect(searchCall).toBeDefined();
    expect(searchCall!.searchParams.get("recherche")).toBe("Contra");
    expect(searchCall!.searchParams.get("region")).toBe("jp");
    expect(searchCall!.searchParams.get("systemeid")).toBe("3");

    expect(result).not.toBeNull();
    expect(result!.coverUrl).toBe("https://cdn.ss/contra-jp.png");
    expect(result!.detectedRegion).toBe("NTSC-J");
  });

  it("picks Super Mario Bros. 3 over Super Mario Bros. when searching for part 3", () => {
    const jeux = [
      {
        id: "1",
        systemeid: "3",
        noms: [
          { region: "us", text: "Super Mario Bros." },
          { region: "jp", text: "Super Mario Bros." },
        ],
      },
      {
        id: "3",
        systemeid: "3",
        noms: [
          { region: "us", text: "Super Mario Bros. 3" },
          { region: "jp", text: "スーパーマリオブラザーズ3" },
        ],
      },
    ];
    const picked = pickBestSearchMatch(jeux, "Super Mario Bros. 3", "3", "jp");
    expect(picked?.id).toBe("3");
  });
});
