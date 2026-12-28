import { describe, expect, test } from "bun:test";
import { catalogIdSerialVariants } from "@shellf/shared";
import {
  isSuperFamicomCode,
  parseSuperFamicomGameHtml,
  parseSuperFamicomSearchLinks,
} from "../superfamicom";

const SAMPLE_HTML = `
<meta name="og:image" property="og:image" itemprop="image" content="https://snes.in/screenshots/sailor-moon/0.png">
<div id="important">
  <h1>Bishoujo Senshi Sailor Moon S - Jousai Rantou! Shuyaku Shudatsusen</h1>
  <h3 class="original">美少女戦士セーラームーンS 場外乱闘！？主役争奪戦</h3>
  <h3 class="producer">エンジェル / Angel</h3>
  <h3 class="serial">SHVC-AQSJ-JPN-(V-941817)</h3>
  <h4 class="date">1994-12-16</h4>
  <h4 class="date">Fighting / Hand To Hand</h4>
</div>
<p class="description">It is likely that this game was developed by <strong>Arc</strong>.</p>
`;

describe("superfamicom.org parser", () => {
  test("strips regional suffix in catalogIdSerialVariants", () => {
    expect(catalogIdSerialVariants("SHVC-AQSJ-JPN")).toContain("SHVC-AQSJ");
    expect(catalogIdSerialVariants("SNS-MW-USA")).toContain("SNS-MW");
  });

  test("detects SNES/SFC serial codes", () => {
    expect(isSuperFamicomCode("SHVC-AQSJ-JPN")).toBe(true);
    expect(isSuperFamicomCode("SNS-MW-USA")).toBe(true);
    expect(isSuperFamicomCode("HVC-ZL")).toBe(false);
  });

  test("parses search links and game metadata HTML", () => {
    const links = parseSuperFamicomSearchLinks(
      `<a href="/info/sailor-moon">A</a><a href="/info/sailor-moon">B</a><a href="/info/other">C</a>`,
    );
    expect(links).toEqual(["/info/sailor-moon", "/info/other"]);

    const parsed = parseSuperFamicomGameHtml(
      SAMPLE_HTML,
      "https://superfamicom.org/info/sailor-moon",
    );
    expect(parsed).toEqual({
      title: "Bishoujo Senshi Sailor Moon S - Jousai Rantou! Shuyaku Shudatsusen",
      japaneseName: "美少女戦士セーラームーンS 場外乱闘！？主役争奪戦",
      publisher: "Angel",
      releaseDate: "1994-12-16",
      description: "It is likely that this game was developed by Arc.",
      genres: ["Fighting", "Hand To Hand"],
      screenshotUrl: "https://snes.in/screenshots/sailor-moon/0.png",
      serial: "SHVC-AQSJ-JPN-(V-941817)",
      sourceUrl: "https://superfamicom.org/info/sailor-moon",
    });
  });
});
