import { describe, expect, it } from "bun:test";
import { applyPatch, detectPatchFormat, PatchError } from "../patcher";

describe("patcher", () => {
  describe("detectPatchFormat", () => {
    it("recognizes .ips and .bps extensions case-insensitively", () => {
      expect(detectPatchFormat("translation.ips")).toBe("ips");
      expect(detectPatchFormat("HACK.IPS")).toBe("ips");
      expect(detectPatchFormat("kaizo.bps")).toBe("bps");
      expect(detectPatchFormat("Redux.BPS")).toBe("bps");
      expect(detectPatchFormat("other.ups")).toBeNull();
      expect(detectPatchFormat("readme.txt")).toBeNull();
    });
  });

  describe("IPS patching", () => {
    it("applies standard write records, RLE records, and grows target buffer", () => {
      const rom = Buffer.from([0x01, 0x02, 0x03, 0x04, 0x05, 0x06]);
      const patch = Buffer.concat([
        Buffer.from("PATCH", "ascii"),
        // Standard record: offset 0x000002, length 3 -> [0xaa, 0xbb, 0xcc]
        Buffer.from([0x00, 0x00, 0x02, 0x00, 0x03, 0xaa, 0xbb, 0xcc]),
        // RLE record: offset 0x000008, size 0, rleSize 4, value 0xfe
        Buffer.from([0x00, 0x00, 0x08, 0x00, 0x00, 0x00, 0x04, 0xfe]),
        Buffer.from("EOF", "ascii"),
      ]);

      const result = applyPatch(rom, patch, "ips");
      expect([...result]).toEqual([
        0x01, 0x02, 0xaa, 0xbb, 0xcc, 0x06, 0x00, 0x00, 0xfe, 0xfe, 0xfe, 0xfe,
      ]);
    });

    it("throws PatchError on invalid IPS header or truncated records", () => {
      const rom = Buffer.from([0x00, 0x01, 0x02, 0x03]);

      expect(() =>
        applyPatch(rom, Buffer.from("WRONG", "ascii"), "ips"),
      ).toThrow(PatchError);

      const truncatedRecord = Buffer.concat([
        Buffer.from("PATCH", "ascii"),
        Buffer.from([0x00, 0x00, 0x01, 0x00, 0x10, 0xff]),
      ]);
      expect(() => applyPatch(rom, truncatedRecord, "ips")).toThrow(PatchError);

      const truncatedRle = Buffer.concat([
        Buffer.from("PATCH", "ascii"),
        Buffer.from([0x00, 0x00, 0x01, 0x00, 0x00, 0x01]),
      ]);
      expect(() => applyPatch(rom, truncatedRle, "ips")).toThrow(PatchError);
    });
  });

  describe("BPS patching", () => {
    it("applies SourceRead, TargetRead, and SourceCopy commands", () => {
      const rom = Buffer.from([0x10, 0x20, 0x30, 0x40]);
      const patch = Buffer.concat([
        Buffer.from("BPS1", "ascii"),
        // sourceSize = 4, targetSize = 6, metadataSize = 0
        Buffer.from([0x04, 0x06, 0x00]),
        // SourceRead length 2: ((2 - 1) << 2) | 0 = 0x04
        Buffer.from([0x04]),
        // TargetRead length 2: ((2 - 1) << 2) | 1 = 0x05 + bytes [0x99, 0x88]
        Buffer.from([0x05, 0x99, 0x88]),
        // SourceCopy length 2: ((2 - 1) << 2) | 2 = 0x06, relOffset -2 -> (2 << 1) | 1 = 0x05
        Buffer.from([0x06, 0x05]),
        // 12-byte CRC footer
        Buffer.alloc(12, 0),
      ]);

      const result = applyPatch(rom, patch, "bps");
      expect([...result]).toEqual([0x10, 0x20, 0x99, 0x88, 0x30, 0x40]);
    });

    it("throws PatchError on invalid BPS magic, source size mismatch, or invalid command", () => {
      const rom = Buffer.from([0x10, 0x20, 0x30, 0x40]);

      expect(() =>
        applyPatch(rom, Buffer.from("BPS0invalid", "ascii"), "bps"),
      ).toThrow(PatchError);

      const wrongSizePatch = Buffer.concat([
        Buffer.from("BPS1", "ascii"),
        Buffer.from([0x08, 0x08, 0x00]),
        Buffer.alloc(12, 0),
      ]);
      expect(() => applyPatch(rom, wrongSizePatch, "bps")).toThrow(PatchError);

      const badCommandPatch = Buffer.concat([
        Buffer.from("BPS1", "ascii"),
        Buffer.from([0x04, 0x04, 0x00]),
        // command 3 (unsupported)
        Buffer.from([0x03]),
        Buffer.alloc(12, 0),
      ]);
      expect(() => applyPatch(rom, badCommandPatch, "bps")).toThrow(PatchError);
    });
  });
});
