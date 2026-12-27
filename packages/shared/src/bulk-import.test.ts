import { describe, expect, test } from "bun:test";
import {
  ROM_EXTENSIONS,
  canonicalizeGameTitle,
  chunkRomUploadTasks,
  computeTitleSimilarity,
  isPirateRomFilename,
  parseRomFilename,
  readAllDirectoryEntries,
  resolveTargetGroup,
  traverseFileSystemEntries,
  type FileSystemDirectoryEntryLike,
  type FileSystemEntryLike,
  type FileSystemFileEntryLike,
  type GroupTargetCandidate,
} from "./index";

const MOCK_GROUPS: GroupTargetCandidate[] = [
  { id: 1, name: "Nintendo Entertainment System", slug: "nes", emulatorCore: "nes" },
  { id: 2, name: "Family Computer", slug: "famicom", emulatorCore: "nes" },
  { id: 3, name: "Super Nintendo", slug: "snes", emulatorCore: "snes" },
  { id: 4, name: "Game Boy", slug: "gb", emulatorCore: "gb" },
  { id: 5, name: "Game Boy Color", slug: "gbc", emulatorCore: "gb" },
  { id: 6, name: "Game Boy Advance", slug: "gba", emulatorCore: "gba" },
  { id: 7, name: "Sega Mega Drive", slug: "megadrive", emulatorCore: "segaMD" },
  { id: 8, name: "Nintendo 64", slug: "n64", emulatorCore: "n64" },
];

describe("canonicalizeGameTitle & computeTitleSimilarity", () => {
  test("normalizes articles, punctuation, dump tags, and Roman numerals", () => {
    expect(canonicalizeGameTitle("The Legend of Zelda (USA) (Rev 1).nes")).toBe(
      "legend of zelda",
    );
    expect(canonicalizeGameTitle("Legend of Zelda, The [!]")).toBe(
      "legend of zelda",
    );
    expect(canonicalizeGameTitle("Adventure Island!")).toBe(
      "adventure island",
    );
    expect(canonicalizeGameTitle("Street Fighter II: Turbo")).toBe(
      "street fighter 2 turbo",
    );
    expect(canonicalizeGameTitle("Contra III - The Alien Wars (USA)")).toBe(
      "contra 3 the alien wars",
    );
    // Must not corrupt standalone "X" into "10"
    expect(canonicalizeGameTitle("Mega Man X (USA)")).toBe("mega man x");
  });

  test("catches 1-2 char dump naming typos while distinguishing sequels", () => {
    expect(
      computeTitleSimilarity("Adventure Island", "Adventure Island!"),
    ).toBe(1);
    expect(computeTitleSimilarity("Contra", "Contraa")).toBeGreaterThanOrEqual(
      0.88,
    );
    expect(
      computeTitleSimilarity("Castlevania", "Castlevana"),
    ).toBeGreaterThanOrEqual(0.88);

    // Sequels must NOT exceed fuzzy duplicate threshold
    expect(computeTitleSimilarity("Mega Man 2", "Mega Man 3")).toBeLessThan(
      0.88,
    );
    expect(computeTitleSimilarity("Contra", "Contra 2")).toBeLessThan(0.88);
    expect(
      computeTitleSimilarity("Super Mario World", "Super Mario Kart"),
    ).toBeLessThan(0.88);
  });

  test("isPirateRomFilename & parseRomFilename detect pirate/unlicensed tags", () => {
    expect(parseRomFilename("Somari (Unl) (J).nes")).toEqual({
      title: "Somari (Unl)",
      region: "NTSC-J",
    });
    expect(isPirateRomFilename("Somari (Unl) (J).nes")).toBe(true);
    expect(isPirateRomFilename("Super Mario Bros. (USA).nes")).toBe(false);
  });
});

describe("resolveTargetGroup", () => {
  test("uses explicitGroupId directly when provided", () => {
    expect(resolveTargetGroup("unknown.zip", MOCK_GROUPS, 6)).toBe(6);
  });

  test("matches parent folder names and aliases before extension", () => {
    expect(resolveTargetGroup("famicom/Contra.zip", MOCK_GROUPS)).toBe(2);
    expect(resolveTargetGroup("roms/fc/ Kunio.zip", MOCK_GROUPS)).toBe(2);
    expect(resolveTargetGroup("collection/snes/Chrono Trigger.zip", MOCK_GROUPS)).toBe(3);
    expect(resolveTargetGroup("genesis/Sonic.zip", MOCK_GROUPS)).toBe(7);
  });

  test("routes .nes NTSC-J filenames to famicom and others to nes when both exist", () => {
    expect(resolveTargetGroup("Rockman 2 (J).nes", MOCK_GROUPS)).toBe(2);
    expect(resolveTargetGroup("Dragon Quest III (Japan).nes", MOCK_GROUPS)).toBe(2);
    expect(resolveTargetGroup("Mega Man 2 (USA).nes", MOCK_GROUPS)).toBe(1);
    expect(resolveTargetGroup("DuckTales (Europe).nes", MOCK_GROUPS)).toBe(1);
    expect(resolveTargetGroup("HomebrewGame.nes", MOCK_GROUPS)).toBe(1);
    expect(resolveTargetGroup("Zelda no Densetsu.fds", MOCK_GROUPS)).toBe(2);
  });

  test("matches cartridge extensions and returns null for ambiguous archives", () => {
    expect(resolveTargetGroup("Super Metroid.sfc", MOCK_GROUPS)).toBe(3);
    expect(resolveTargetGroup("Tetris.gb", MOCK_GROUPS)).toBe(4);
    expect(resolveTargetGroup("Pokemon Crystal.gbc", MOCK_GROUPS)).toBe(5);
    expect(resolveTargetGroup("Metroid Fusion.gba", MOCK_GROUPS)).toBe(6);
    expect(resolveTargetGroup("Streets of Rage 2.md", MOCK_GROUPS)).toBe(7);
    expect(resolveTargetGroup("Mario 64.z64", MOCK_GROUPS)).toBe(8);
    expect(resolveTargetGroup("MysteryArchive.zip", MOCK_GROUPS)).toBeNull();
    expect(resolveTargetGroup("MysteryArchive.7z", MOCK_GROUPS)).toBeNull();
    expect(Object.keys(ROM_EXTENSIONS).length).toBeGreaterThanOrEqual(23);
  });
});

describe("readAllDirectoryEntries & traverseFileSystemEntries", () => {
  function makeMockFileEntry(name: string, fullPath: string): FileSystemFileEntryLike {
    return {
      isFile: true,
      isDirectory: false,
      name,
      fullPath,
      file: (cb) => cb(new File(["rom-bytes"], name)),
    };
  }

  test("loops readEntries() across 100-entry batches until empty", async () => {
    const totalEntries: FileSystemEntryLike[] = Array.from(
      { length: 235 },
      (_, idx) => makeMockFileEntry(`Game_${idx + 1}.nes`, `/nes/Game_${idx + 1}.nes`),
    );

    let cursor = 0;
    const paginatedReader = {
      readEntries(cb: (entries: FileSystemEntryLike[]) => void) {
        const slice = totalEntries.slice(cursor, cursor + 100);
        cursor += 100;
        cb(slice);
      },
    };

    const collected = await readAllDirectoryEntries(paginatedReader);
    expect(collected.length).toBe(235);

    // Reset cursor and test full recursive directory traversal + non-ROM filtering
    cursor = 0;
    const mixedEntries: FileSystemEntryLike[] = [
      ...totalEntries.slice(0, 110),
      makeMockFileEntry(".DS_Store", "/nes/.DS_Store"),
      makeMockFileEntry("Thumbs.db", "/nes/Thumbs.db"),
      makeMockFileEntry("readme.txt", "/nes/readme.txt"),
      makeMockFileEntry("Contra.sav", "/nes/Contra.sav"),
      makeMockFileEntry("Translation.ips", "/nes/Translation.ips"),
    ];
    let mixedCursor = 0;
    const rootDir: FileSystemDirectoryEntryLike = {
      isFile: false,
      isDirectory: true,
      name: "nes",
      fullPath: "/nes",
      createReader: () => ({
        readEntries(cb) {
          const batch = mixedEntries.slice(mixedCursor, mixedCursor + 100);
          mixedCursor += 100;
          cb(batch);
        },
      }),
    };

    const result = await traverseFileSystemEntries([rootDir]);
    expect(result.romFiles.length).toBe(110);
    expect(result.ignoredCount).toBe(5);
    expect(result.romFiles[0]?.relativePath).toBe("nes/Game_1.nes");
  });

  test("chunkRomUploadTasks respects max files and max byte limits with large ROM fallback", () => {
    const smallTasks = Array.from({ length: 105 }, (_, i) => ({
      id: i,
      file: { size: 512 * 1024 }, // 512 KB
    }));
    const chunks = chunkRomUploadTasks(smallTasks, 10, 35 * 1024 * 1024);
    expect(chunks.length).toBe(11);
    expect(chunks[0]!.length).toBe(10);
    expect(chunks[10]!.length).toBe(5);

    const withHugeDisc = [
      { id: 1, file: { size: 10 * 1024 * 1024 } },
      { id: 2, file: { size: 60 * 1024 * 1024 } }, // Single 60 MB ROM > 35 MB chunk cap
      { id: 3, file: { size: 5 * 1024 * 1024 } },
    ];
    const discChunks = chunkRomUploadTasks(withHugeDisc, 10, 35 * 1024 * 1024);
    expect(discChunks.map((c) => c.map((x) => x.id))).toEqual([[1], [2], [3]]);
  });
});
