import { describe, expect, test } from "bun:test";
import {
  mapSlugToIgdbPlatformId,
  parseIgdbGame,
} from "../igdb";

describe("IGDB client helpers", () => {
  test("maps shellf group slugs to IGDB platform IDs", () => {
    expect(mapSlugToIgdbPlatformId("famicom")).toBe(18);
    expect(mapSlugToIgdbPlatformId("nes")).toBe(18);
    expect(mapSlugToIgdbPlatformId("snes")).toBe(19);
    expect(mapSlugToIgdbPlatformId("gb")).toBe(33);
    expect(mapSlugToIgdbPlatformId("ps1")).toBe(7);
    expect(mapSlugToIgdbPlatformId("unknown")).toBeNull();
  });

  test("parses IGDB game response and selects Japanese alternative title", () => {
    const raw = {
      id: 1234,
      name: "DuckTales 2",
      summary: "Scrooge McDuck travels the world in search of treasure.",
      first_release_date: 735523200,
      rating: 82.4,
      cover: { image_id: "co1abc" },
      screenshots: [{ image_id: "sc9xyz" }],
      genres: [{ name: "Platform" }, { name: "Adventure" }],
      alternative_names: [
        { name: "Duck Tales 2", comment: "Other" },
        { name: "ダックテイルズ2", comment: "Japanese title" },
      ],
      involved_companies: [
        { developer: true, publisher: false, company: { name: "Make Software" } },
        { developer: false, publisher: true, company: { name: "Capcom" } },
      ],
    };

    const parsed = parseIgdbGame(raw);
    expect(parsed).toMatchObject({
      externalId: "1234",
      title: "DuckTales 2",
      altTitle: "ダックテイルズ2",
      developer: "Make Software",
      publisher: "Capcom",
      rating: 8.2,
      releaseDate: "1993-04-23",
      genres: ["Platform", "Adventure"],
      coverUrl: "https://images.igdb.com/igdb/image/upload/t_cover_big/co1abc.jpg",
      screenshots: ["https://images.igdb.com/igdb/image/upload/t_screenshot_big/sc9xyz.jpg"],
    });
  });
});
