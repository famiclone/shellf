import { describe, expect, test } from "bun:test";
import {
  indexPlayStationGameDb,
  isPlayStationCode,
} from "../psx-gamedb";

describe("psx-gamedb parser", () => {
  test("detects PS1 and PS2 serial codes", () => {
    expect(isPlayStationCode("SLPS-00001")).toBe(true);
    expect(isPlayStationCode("SCPS-10001")).toBe(true);
    expect(isPlayStationCode("SLUS-20001")).toBe(true);
    expect(isPlayStationCode("SLES-50001")).toBe(true);
    expect(isPlayStationCode("ALCH-00001")).toBe(true);
    expect(isPlayStationCode("HVC-ZL")).toBe(false);
    expect(isPlayStationCode("DMG-L6J")).toBe(false);
  });

  test("indexes PSX and PS2 entries normalizing arrays and trailing dots", () => {
    const psx = indexPlayStationGameDb(
      {
        "SLPS-00001": {
          serial: "SLPS-00001",
          title: "Ridge Racer",
          developer: "Namco",
          publisher: "Namco",
          genre: ["Driving", "Racing"],
          region: "NTSC-J",
          release_date: "1994-12-03",
        },
      },
      "psx",
    );
    expect(psx.get("SLPS00001")).toEqual({
      title: "Ridge Racer",
      serial: "SLPS-00001",
      developer: "Namco",
      publisher: "Namco",
      genres: ["Driving", "Racing"],
      region: "NTSC-J",
      releaseDate: "1994-12-03",
      platformSlug: "psx",
    });

    const ps2 = indexPlayStationGameDb(
      {
        "ALCH-00001": {
          serial: "ALCH-00001",
          title: "Katakamuna: Ushinawareta Ingaritsu",
          developer: ["Alchemist", "NDCP"],
          publisher: "Alchemist",
          genre: "Adventure.",
          region: "NTSC-J",
          release_date: "2004-11-25",
        },
      },
      "ps2",
    );
    expect(ps2.get("ALCH00001")).toEqual({
      title: "Katakamuna: Ushinawareta Ingaritsu",
      serial: "ALCH-00001",
      developer: "Alchemist, NDCP",
      publisher: "Alchemist",
      genres: ["Adventure"],
      region: "NTSC-J",
      releaseDate: "2004-11-25",
      platformSlug: "ps2",
    });
  });
});
