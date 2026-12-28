import { describe, expect, test } from "bun:test";
import {
  cleanGbHwDbTitle,
  detectGbPlatformSlug,
  findBestGbHwDbMatch,
  isGbHwDbCode,
  parseGbHwDbCatalogHtml,
} from "../gbhwdb";

const SAMPLE_HTML = `
<tr class="submission-list-item empty"><td>Super Mario Land 2 - 6-tsu no Kinka (Japan)</td><td class="submission-list-item__rom-id">DMG-L6J-0</td><td></td><td></td><td></td><td></td><td>0</td></tr>
<tr class="submission-list-item"><td><a class="submission-list-item__link" href="/cartridges/DMG-L6J-2/"><div class="submission-list-item__photos"><picture><img class="thumbnail" src="/static/DMG-L6J-2/ged-1_thumbnail_80.jpg?ts=dn2vgr6n1ync"></picture></div>Super Mario Land 2 - 6-tsu no Kinka (Japan) (Rev 2)</a></td><td class="submission-list-item__rom-id"><a href="/cartridges/DMG-L6J-2/">DMG-L6J-2</a></td><td><span>1994<br></span></td><td><span>DMG-L6J<br></span><span>DMG-L6J-JPN<br></span></td><td>DMG-DECN-02</td><td><span>MBC1B<br></span></td><td>2</td></tr>
`;

describe("gbhwdb parser", () => {
  test("detects Game Boy codes and platform slugs", () => {
    expect(isGbHwDbCode("DMG-L6J")).toBe(true);
    expect(isGbHwDbCode("CGB-BXTJ")).toBe(true);
    expect(isGbHwDbCode("AGB-BPEJ")).toBe(true);
    expect(isGbHwDbCode("HVC-ZL")).toBe(false);

    expect(detectGbPlatformSlug("DMG-L6J")).toBe("gb");
    expect(detectGbPlatformSlug("CGB-BXTJ")).toBe("gbc");
    expect(detectGbPlatformSlug("AGB-BPEJ")).toBe("gba");
  });

  test("parses rows and prefers the revision with cartridge photo", () => {
    const rows = parseGbHwDbCatalogHtml(SAMPLE_HTML, "gb");
    expect(rows.length).toBe(2);

    const best = findBestGbHwDbMatch(rows, "DMG-L6J");
    expect(best).not.toBeNull();
    expect(best?.romId).toBe("DMG-L6J-2");
    expect(best?.year).toBe("1994");
    expect(best?.region).toBe("NTSC-J");
    expect(best?.cartridgeUrl).toBe(
      "https://gbhwdb.gekkio.fi/static/DMG-L6J-2/ged-1_01_front.jpg?ts=dn2vgr6n1ync",
    );
    expect(cleanGbHwDbTitle(best!.title)).toBe(
      "Super Mario Land 2 - 6-tsu no Kinka",
    );
  });
});
