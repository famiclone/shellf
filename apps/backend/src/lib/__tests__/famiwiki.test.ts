import { describe, expect, test } from "bun:test";
import { parseFamiWikiPageTitle, parseQuickAddInput } from "@shellf/shared";
import {
  extractInfoboxCodes,
  parseFamiWikiInfobox,
  parseFamiWikiSoftwareListRow,
} from "../famiwiki";

const SAMPLE_WIKITEXT = `{{Infobox-new
| name             = ''4 Nin Uchi Mahjong''
| title            = ''4 Nin Uchi Mahjong''
| japanese-name    = 4人打ち麻雀
| alt-name         = ''4 Player Mahjong''
| background-color = 4EDC9A
| text-color       = 000
| image            = <tabber>
|-| FC =
{{#tag:tabber
| Box Art = [[File:4 Nin Uchi Mahjong FC Box Art.png|300px]]
{{!}}-{{!}} Cartridge = [[File:4 Nin Uchi Mahjong FC Cartridge.png|300px]]
}}
</tabber>
| developer        = [[Hudson Soft]]
| publisher        = [[Nintendo]]
| price            = {{yen|4500|November 1984}}
| product-code     = {{icons|FC Media|HVC-FJ}}
| language         = {{languages|jp=1}}
| genre            = {{genres|tab=1}}
| mode             = {{modes|player=1}}
| release          = '''[[Family Computer]]''':<br>{{flag|Japan|November 2, 1984}}
}}`;

describe("parseFamiWikiInfobox", () => {
  test("extracts title, Japanese name, codes, developer, publisher, release, and box art", () => {
    const parsed = parseFamiWikiInfobox(SAMPLE_WIKITEXT);
    expect(parsed.title).toBe("4 Nin Uchi Mahjong");
    expect(parsed.japaneseName).toBe("4人打ち麻雀");
    expect(parsed.altName).toBe("4 Player Mahjong");
    expect(parsed.developer).toBe("Hudson Soft");
    expect(parsed.publisher).toBe("Nintendo");
    expect(parsed.releaseDate).toBe("November 2, 1984");
    expect(parsed.boxArtFile).toBe("File:4 Nin Uchi Mahjong FC Box Art.png");
    expect(parsed.cartridgeFile).toBe("File:4 Nin Uchi Mahjong FC Cartridge.png");
    expect(parsed.codes).toContain("HVC-FJ");
  });

  test("extractInfoboxCodes matches exact serial codes and ignores unrelated pages", () => {
    expect(extractInfoboxCodes(SAMPLE_WIKITEXT)).toEqual(["HVC-FJ"]);
    expect(extractInfoboxCodes("{{Infobox-new | product-code = {{icons|FC Media|HVC-BA}} }}")).toEqual([
      "HVC-BA",
    ]);
    expect(
      extractInfoboxCodes("| product-code = {{icons|FC Media|RC810|NES Media|NES-GR}}"),
    ).toEqual(["RC810", "NES-GR"]);
    expect(
      extractInfoboxCodes("| product-code = {{icons|FC Media|SS2-4900}}"),
    ).toEqual(["SS2-4900"]);
  });

  test("prefers JPN FC box art and cartridge over USA NES / FDS for HVC-* codes", () => {
    const zeldaWiki = `{{Infobox-new
| title = The Hyrule Fantasy: Zelda no Densetsu
| product-code = {{icons|FC Media|HVC-ZL}}
| image =
[[File:The Hyrule Fantasy Zelda no Densetsu JPN FDS Box Art.jpg|300px]]
[[File:The Legend of Zelda USA NES Box Art.jpg|300px]]
[[File:The Legend of Zelda USA NES Cartridge.png|300px]]
[[File:The Hyrule Fantasy Zelda no Densetsu 1 JPN FC Box Art.jpg|300px]]
[[File:The Hyrule Fantasy Zelda no Densetsu 1 JPN FC Cartridge.png|300px]]
}}`;
    const parsed = parseFamiWikiInfobox(zeldaWiki, "HVC-ZL");
    expect(parsed.boxArtFile).toBe(
      "File:The Hyrule Fantasy Zelda no Densetsu 1 JPN FC Box Art.jpg",
    );
    expect(parsed.cartridgeFile).toBe(
      "File:The Hyrule Fantasy Zelda no Densetsu 1 JPN FC Cartridge.png",
    );
  });

  test("parses fallback rows from List of Family Computer software (e.g. CAP-DW)", () => {
    const table = `
|-
| ''[[DuckTales 2]]'' || ''DuckTales 2'' || [[Make Software]] || [[Capcom]] || April 23, 1993 || CAP-DW
|-
| ''[[Dungeon Kid]]'' || --- || [[Pixel]] || [[Quest]] || August 31, 1990 || QST-DK
`;
    const hit = parseFamiWikiSoftwareListRow(table, "CAP-DW");
    expect(hit).toMatchObject({
      title: "DuckTales 2",
      developer: "Make Software",
      publisher: "Capcom",
      releaseDate: "April 23, 1993",
      codes: ["CAP-DW"],
    });
  });

  test("parses FamiWiki URLs in quick-add input including trailing dots and conditions", () => {
    expect(parseFamiWikiPageTitle("https://famiwiki.net/wiki/Super_Mario_Bros.")).toBe(
      "Super Mario Bros.",
    );
    expect(parseFamiWikiPageTitle("https://famiwiki.net/wiki/DuckTales_2")).toBe(
      "DuckTales 2",
    );
    expect(parseFamiWikiPageTitle("HVC-ZL")).toBeNull();

    const entries = parseQuickAddInput(
      "https://famiwiki.net/wiki/Super_Mario_Bros. cart\nHVC-ZL",
      "cib",
    );
    expect(entries).toEqual([
      {
        code: "Super Mario Bros.",
        codeType: "url",
        groupSlug: "famicom",
        region: "NTSC-J",
        condition: "cart_only",
      },
      {
        code: "HVC-ZL",
        codeType: "serial",
        groupSlug: "famicom",
        region: "NTSC-J",
        condition: "cib",
      },
    ]);
  });

  test("prefers JPN FC cartridge over USA NES when region is NTSC-J even with NES-* code", () => {
    const wikitext = `{{Infobox-new
| title = ''Dragon Ball: Shenron no Nazo''
| product-code = NES-DP
}}
[[File:Dragon Power - USA NES Cartridge.png]]
[[File:Dragon Ball Shenron no Nazo - JPN FC Cartridge.png]]
[[File:Dragon Power - USA NES Box Art.png]]
[[File:Dragon Ball Shenron no Nazo - JPN FC Box Art.png]]`;

    const parsed = parseFamiWikiInfobox(wikitext, "NES-DP", {
      region: "NTSC-J",
      groupSlug: "famicom",
    });
    expect(parsed.cartridgeFile).toBe(
      "File:Dragon Ball Shenron no Nazo - JPN FC Cartridge.png",
    );
    expect(parsed.boxArtFile).toBe(
      "File:Dragon Ball Shenron no Nazo - JPN FC Box Art.png",
    );
  });

  test("expands {{flag|...}} templates in publisher and matches Cart filenames", () => {
    const wikitext = `{{Infobox-new
| title = ''Super Star Pro Wrestling''
| publisher = {{flag|Japan|Pony Canyon|USA|FCI}}
| developer = Nichibutsu
| release = {{flag|Japan|December 9, 1989}}
| product-code = PNF-S9
}}
[[File:Super Star Pro Wrestling - JPN FC Cart.png]]`;

    const jp = parseFamiWikiInfobox(wikitext, "PNF-S9", {
      region: "NTSC-J",
      groupSlug: "famicom",
    });
    expect(jp.publisher).toBe("Pony Canyon");
    expect(jp.releaseDate).toBe("December 9, 1989");
    expect(jp.cartridgeFile).toBe("File:Super Star Pro Wrestling - JPN FC Cart.png");

    const us = parseFamiWikiInfobox(wikitext, "PNF-S9", {
      region: "NTSC-U",
      groupSlug: "nes",
    });
    expect(us.publisher).toBe("FCI");
  });
});
