import { describe, expect, it } from "bun:test";
import {
  cleanRomSearchTitle,
  createItemSchema,
  parseRomFilename,
  updateItemSchema,
} from "../index";

describe("parseRomFilename", () => {
  it("detects standard No-Intro region tags and strips them from title", () => {
    expect(parseRomFilename("Super Mario Bros. (USA).nes")).toEqual({
      title: "Super Mario Bros",
      region: "NTSC-U",
    });
    expect(parseRomFilename("Chrono Trigger (Japan).sfc")).toEqual({
      title: "Chrono Trigger",
      region: "NTSC-J",
    });
    expect(parseRomFilename("Terranigma (Europe).sfc")).toEqual({
      title: "Terranigma",
      region: "PAL",
    });
    expect(parseRomFilename("Tetris (World).gb")).toEqual({
      title: "Tetris",
      region: "OTHER",
    });
  });

  it("supports multi-region lists and compact GoodTools region codes", () => {
    expect(parseRomFilename("Pokemon Red (USA, Europe).gb")).toEqual({
      title: "Pokemon Red",
      region: "NTSC-U",
    });
    expect(parseRomFilename("Sonic the Hedgehog (JUE).md")).toEqual({
      title: "Sonic the Hedgehog",
      region: "NTSC-J",
    });
    expect(parseRomFilename("Streets of Rage (UE).bin")).toEqual({
      title: "Streets of Rage",
      region: "PAL",
    });
  });

  it("preserves revision, pirate, and unlicensed tags while extracting region", () => {
    expect(parseRomFilename("The Legend of Zelda (USA) (Rev 1).nes")).toEqual({
      title: "The Legend of Zelda (Rev 1)",
      region: "NTSC-U",
    });
    expect(parseRomFilename("Somari (Asia) (Unl).nes")).toEqual({
      title: "Somari (Asia) (Unl)",
      region: null,
    });
    expect(parseRomFilename("Contra (U) [!].nes")).toEqual({
      title: "Contra [!]",
      region: "NTSC-U",
    });
    expect(parseRomFilename("Super Mario World 64 (Unl) [p1].md")).toEqual({
      title: "Super Mario World 64 (Unl) [p1]",
      region: null,
    });
  });

  it("handles directory prefixes, multiple dots, and missing extensions", () => {
    expect(parseRomFilename("roms/gba/Metroid Fusion (Europe).gba")).toEqual({
      title: "Metroid Fusion",
      region: "PAL",
    });
    expect(parseRomFilename("C:\\roms\\nes\\Dr. Mario (Japan, USA).nes")).toEqual({
      title: "Dr. Mario",
      region: "NTSC-J",
    });
    expect(parseRomFilename("Homebrew Demo")).toEqual({
      title: "Homebrew Demo",
      region: null,
    });
  });

  it("handles edge cases gracefully", () => {
    expect(parseRomFilename("")).toEqual({
      title: "",
      region: null,
    });
    expect(parseRomFilename(".nes")).toEqual({
      title: ".nes",
      region: null,
    });
    expect(parseRomFilename("(Japan).nes")).toEqual({
      title: "(Japan)",
      region: "NTSC-J",
    });
  });
});

describe("cleanRomSearchTitle", () => {
  it("strips all No-Intro and GoodTools revision/dump tags for search fallback", () => {
    expect(cleanRomSearchTitle("Akumajou Densetsu (Japan) (Rev A) [!].nes")).toBe(
      "Akumajou Densetsu",
    );
    expect(cleanRomSearchTitle("The Legend of Zelda (USA) (Rev 1).nes")).toBe(
      "The Legend of Zelda",
    );
    expect(cleanRomSearchTitle("Super Mario World 64 (Unl) [p1].md")).toBe(
      "Super Mario World 64",
    );
  });
});

describe("digital-first item schemas", () => {
  it("accepts minimal item creation with only groupId and title", () => {
    const parsed = createItemSchema.safeParse({
      groupId: 1,
      title: "Contra",
    });
    expect(parsed.success).toBe(true);
    if (parsed.success) {
      expect(parsed.data.isOwned).toBeUndefined();
      expect(parsed.data.condition).toBeUndefined();
      expect(parsed.data.purchasePrice).toBeUndefined();
      expect(parsed.data.currency).toBeUndefined();
    }
  });

  it("allows toggling isOwned via updateItemSchema without physical fields", () => {
    const parsed = updateItemSchema.safeParse({ isOwned: true });
    expect(parsed.success).toBe(true);
  });
});
