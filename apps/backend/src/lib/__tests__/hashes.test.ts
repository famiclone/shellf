import { describe, expect, it } from "bun:test";
import { computeRomHashes } from "../hashes";

describe("computeRomHashes", () => {
  it("computes standard empty-buffer digests", () => {
    const empty = Buffer.alloc(0);
    expect(computeRomHashes(empty)).toEqual({
      crc32: "00000000",
      md5: "D41D8CD98F00B204E9800998ECF8427E",
      sha1: "DA39A3EE5E6B4B0D3255BFEF95601890AFD80709",
      size: 0,
    });
  });

  it("matches canonical IEEE/RFC/FIPS test vectors for ASCII payloads", () => {
    expect(computeRomHashes(Buffer.from("abc", "ascii"))).toEqual({
      crc32: "352441C2",
      md5: "900150983CD24FB0D6963F7D28E17F72",
      sha1: "A9993E364706816ABA3E25717850C26C9CD0D89D",
      size: 3,
    });

    expect(computeRomHashes(Buffer.from("123456789", "ascii"))).toEqual({
      crc32: "CBF43926",
      md5: "25F9E794323B453885F5181F1B624D0B",
      sha1: "F7C3BC1D808E04732ADF679965CCC34CA7AE3441",
      size: 9,
    });
  });

  it("is deterministic across repeated invocations on binary buffers", () => {
    const inesHeader = Buffer.from([
      0x4e, 0x45, 0x53, 0x1a, 0x02, 0x01, 0x01, 0x00,
      0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00,
    ]);
    const first = computeRomHashes(inesHeader);
    const second = computeRomHashes(inesHeader);

    expect(first).toEqual(second);
    expect(first.size).toBe(16);
    expect(first.crc32).toMatch(/^[0-9A-F]{8}$/);
    expect(first.md5).toMatch(/^[0-9A-F]{32}$/);
    expect(first.sha1).toMatch(/^[0-9A-F]{40}$/);
  });
});
