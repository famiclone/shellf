import { describe, expect, test } from "bun:test";
import {
  extractWiiGameId,
  inferWiiRegionFromId,
  isWiiCode,
  parseGameTdbHtml,
} from "../gametdb";

const SAMPLE_HTML = `
<h1 class="notranslate">RMGJ01 - Super Mario Galaxy</h1>
<table>
<tr><td class="head notranslate">title (EN)</td><td>Super Mario Galaxy</td></tr>
<tr><td class="headtop notranslate">synopsis (EN)</td><td>Become Mario as he traverses gravity-bending galaxies.<br clear="all" /><br clear="all" />Shake it!</td></tr>
<tr><td class="head notranslate">title (JA)</td><td>スーパーマリオギャラクシー</td></tr>
</table>
`;

describe("gametdb parser", () => {
  test("detects Wii Game IDs and infers region", () => {
    expect(isWiiCode("RMGJ01")).toBe(true);
    expect(isWiiCode("RVL-RMGJ-JPN")).toBe(true);
    expect(isWiiCode("HVC-ZL")).toBe(false);

    expect(extractWiiGameId("RMGJ01")).toBe("RMGJ01");
    expect(inferWiiRegionFromId("RMGJ01")).toBe("NTSC-J");
    expect(inferWiiRegionFromId("RMGE01")).toBe("NTSC-U");
    expect(inferWiiRegionFromId("RMGP01")).toBe("PAL");
  });

  test("parses GameTDB HTML table metadata and art URLs", () => {
    const parsed = parseGameTdbHtml(SAMPLE_HTML, "RMGJ01");
    expect(parsed).toEqual({
      gameId: "RMGJ01",
      title: "Super Mario Galaxy",
      japaneseName: "スーパーマリオギャラクシー",
      description:
        "Become Mario as he traverses gravity-bending galaxies.\n\nShake it!",
      coverUrl: "https://art.gametdb.com/wii/cover/JA/RMGJ01.png",
      discUrl: "https://art.gametdb.com/wii/disc/JA/RMGJ01.png",
      region: "NTSC-J",
      platformSlug: "wii",
      sourceUrl: "https://www.gametdb.com/Wii/RMGJ01",
    });
  });
});
