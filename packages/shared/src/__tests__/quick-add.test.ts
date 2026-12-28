import { describe, expect, test } from "bun:test";
import {
  detectCodeInfo,
  parseQuickAddInput,
} from "../quick-add";

describe("detectCodeInfo", () => {
  test("detects PS1 NTSC-J serial code", () => {
    const info = detectCodeInfo("slps-01056");
    expect(info).toEqual({
      code: "SLPS-01056",
      codeType: "serial",
      groupSlug: "ps1",
      region: "NTSC-J",
    });
  });

  test("detects Super Famicom serial code", () => {
    const info = detectCodeInfo("SHVC-P-ACTJ");
    expect(info).toEqual({
      code: "SHVC-P-ACTJ",
      codeType: "serial",
      groupSlug: "snes",
      region: "NTSC-J",
    });
  });

  test("detects Game Boy USA serial code", () => {
    const info = detectCodeInfo("DMG-AAUE-USA");
    expect(info).toEqual({
      code: "DMG-AAUE-USA",
      codeType: "serial",
      groupSlug: "gb",
      region: "NTSC-U",
    });
  });

  test("detects EAN-13 barcode", () => {
    const info = detectCodeInfo("4902370505160");
    expect(info).toEqual({
      code: "4902370505160",
      codeType: "barcode",
      groupSlug: null,
      region: "NTSC-J",
    });
  });

  test("detects UPC-A barcode", () => {
    const info = detectCodeInfo("045496730925");
    expect(info).toEqual({
      code: "045496730925",
      codeType: "barcode",
      groupSlug: null,
      region: "NTSC-U",
    });
  });

  test("handles unknown serial gracefully", () => {
    const info = detectCodeInfo("UNKNOWN-999");
    expect(info).toEqual({
      code: "UNKNOWN-999",
      codeType: "serial",
      groupSlug: null,
      region: null,
    });
  });
});

describe("parseQuickAddInput", () => {
  test("parses multiline input with inline condition overrides and deduplicates codes", () => {
    const raw = `
      SLPS-01056 cib
      SHVC-P-ACTJ loose, 4902370505160 sealed
      DMG-AAUE-USA
      slps-01056
      UNKNOWN-999 boxed
    `;
    const entries = parseQuickAddInput(raw, "cib");
    expect(entries).toHaveLength(5);
    expect(entries[0]).toMatchObject({ code: "SLPS-01056", codeType: "serial", condition: "cib", groupSlug: "ps1", region: "NTSC-J" });
    expect(entries[1]).toMatchObject({ code: "SHVC-P-ACTJ", codeType: "serial", condition: "loose", groupSlug: "snes", region: "NTSC-J" });
    expect(entries[2]).toMatchObject({ code: "4902370505160", codeType: "barcode", condition: "sealed", region: "NTSC-J" });
    expect(entries[3]).toMatchObject({ code: "DMG-AAUE-USA", codeType: "serial", condition: "cib", groupSlug: "gb", region: "NTSC-U" });
    expect(entries[4]).toMatchObject({ code: "UNKNOWN-999", codeType: "serial", condition: "cib", groupSlug: null, region: null });
  });

  test("returns empty array for blank input", () => {
    expect(parseQuickAddInput("   \n ,  ", "loose")).toEqual([]);
  });

  test("strips markdown bullet prefixes and surrounding punctuation", () => {
    const raw = `
- HVC-PN
- TFS-BK
- HVC-GF
- SHI-UU
- HVC-YO
- SQF-KG
`;
    const entries = parseQuickAddInput(raw, "cart_only");
    expect(entries.map((e) => e.code)).toEqual([
      "HVC-PN",
      "TFS-BK",
      "HVC-GF",
      "SHI-UU",
      "HVC-YO",
      "SQF-KG",
    ]);
  });
});
