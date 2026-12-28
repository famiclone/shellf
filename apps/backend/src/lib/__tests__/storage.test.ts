import { afterEach, describe, expect, it } from "bun:test";
import { join, resolve } from "node:path";
import {
  paths,
  relativeToData,
  resolveFromData,
  resolveStoragePath,
   romPath,
  setRomLibraryRoot,
} from "../storage";

const originalRomsDir = process.env.ROMS_DIR;

afterEach(() => {
  setRomLibraryRoot(null);
  if (originalRomsDir === undefined) {
    delete process.env.ROMS_DIR;
  } else {
    process.env.ROMS_DIR = originalRomsDir;
  }
});

describe("storage path helpers", () => {
  describe("relativeToData", () => {
    it("returns normalized POSIX paths relative to DATA_DIR", () => {
      const full = join(paths.root, "roms", "1", "2", "Super Mario.nes");
      expect(relativeToData(full)).toBe("roms/1/2/Super Mario.nes");

      const unnormalized = join(paths.root, "roms", "1", "..", "2", "Mario.nes");
      expect(relativeToData(unnormalized)).toBe("roms/2/Mario.nes");
    });

    it("rejects paths escaping DATA_DIR or sibling prefix directories", () => {
      expect(() => relativeToData(join(paths.root, "..", "outside.db"))).toThrow();
      expect(() => relativeToData(`${paths.root}-sibling/secret.bin`)).toThrow();
      expect(() => relativeToData("/etc/passwd")).toThrow();
      expect(() => relativeToData(paths.root)).toThrow();
    });
  });

  describe("resolveStoragePath (local DATA_DIR)", () => {
    it("resolves valid relative storage paths inside DATA_DIR", () => {
      expect(resolveStoragePath("roms/1/2/game.nes")).toBe(
        join(paths.root, "roms", "1", "2", "game.nes"),
      );
      expect(resolveFromData("media/5/box.png")).toBe(
        join(paths.root, "media", "5", "box.png"),
      );
    });

    it("rejects local path traversal, absolute paths, and sibling escapes", () => {
      expect(() => resolveStoragePath("../shellf.db")).toThrow();
      expect(() => resolveStoragePath("../../etc/passwd")).toThrow();
      expect(() => resolveStoragePath("roms/1/../../../../etc/passwd")).toThrow();
      expect(() => resolveStoragePath("..\\..\\secret.txt")).toThrow();
      expect(() => resolveStoragePath("/etc/passwd")).toThrow();
      expect(() => resolveStoragePath("")).toThrow();
      expect(() => resolveStoragePath(".")).toThrow();
      expect(() => romPath(1, 2, "../../escape.nes")).toThrow();
    });
  });

  describe("resolveStoragePath (library: prefix)", () => {
    it("throws when ROM library root is not configured", () => {
      delete process.env.ROMS_DIR;
      setRomLibraryRoot(null);
      expect(() => resolveStoragePath("library:gb/Tetris.gb")).toThrow(
        /not configured/i,
      );
    });

    it("resolves library: paths under setRomLibraryRoot or ROMS_DIR", () => {
      const mockLib = resolve("/tmp/shellf-test-roms");
      setRomLibraryRoot(mockLib);

      expect(resolveStoragePath("library:gb/Tetris (World).gb")).toBe(
        join(mockLib, "gb", "Tetris (World).gb"),
      );

      setRomLibraryRoot(null);
      process.env.ROMS_DIR = "/tmp/shellf-env-roms";
      expect(resolveStoragePath("library:snes/Chrono Trigger.sfc")).toBe(
        join(resolve("/tmp/shellf-env-roms"), "snes", "Chrono Trigger.sfc"),
      );
    });

    it("rejects path traversal and absolute targets in library: paths", () => {
      setRomLibraryRoot("/tmp/shellf-test-roms");

      expect(() => resolveStoragePath("library:")).toThrow();
      expect(() => resolveStoragePath("library:../outside.nes")).toThrow();
      expect(() => resolveStoragePath("library:gb/../../etc/passwd")).toThrow();
      expect(() => resolveStoragePath("library:..\\..\\outside.nes")).toThrow();
      expect(() => resolveStoragePath("library:/etc/passwd")).toThrow();
      expect(() =>
        resolveStoragePath("library:../shellf-test-roms-evil/rom.nes"),
      ).toThrow();
    });
  });
});
