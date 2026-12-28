import { describe, expect, test } from "bun:test";
import { matchesItemSearch } from "../item-search";

const SAMPLE = {
  title: "Dragon Ball: Shenron no Nazo",
  altTitle: "ドラゴンボール 神龍の謎",
  canonicalTitle: "dragon ball shenron no nazo",
  catalogId: "HVC-DB",
  group: { name: "Family Computer", slug: "famicom" },
  scrapedMetadata: { releaseDate: "1986-11-27" },
  itemTags: [{ tag: { name: "Action" } }, { tag: { name: "Platform" } }],
};

describe("matchesItemSearch", () => {
  test("matches title, Japanese altTitle, catalog code, year, genre, and group", () => {
    expect(matchesItemSearch(SAMPLE, "shenron")).toBe(true);
    expect(matchesItemSearch(SAMPLE, "神龍")).toBe(true);
    expect(matchesItemSearch(SAMPLE, "hvc-db")).toBe(true);
    expect(matchesItemSearch(SAMPLE, "hvc db")).toBe(true);
    expect(matchesItemSearch(SAMPLE, "hvcdb")).toBe(true);
    expect(matchesItemSearch(SAMPLE, "1986")).toBe(true);
    expect(matchesItemSearch(SAMPLE, "platform")).toBe(true);
    expect(matchesItemSearch(SAMPLE, "famicom")).toBe(true);
  });

  test("applies AND logic across multiple terms", () => {
    expect(matchesItemSearch(SAMPLE, "dragon 1986 action")).toBe(true);
    expect(matchesItemSearch(SAMPLE, "dragon 1990")).toBe(false);
    expect(matchesItemSearch(SAMPLE, "rpg")).toBe(false);
  });
});
