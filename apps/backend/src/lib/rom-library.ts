import {
  DEFAULT_GROUPS,
  ROM_LIBRARY_AUTO_GROUPS,
  ROM_LIBRARY_FOLDER_ALIASES,
  parseRomFilename,
  type RomLibraryScanResult,
} from "@shellf/shared";
import { eq } from "drizzle-orm";
import {
  existsSync,
  readdirSync,
  readFileSync,
  statSync,
} from "node:fs";
import { basename, extname, join } from "node:path";
import { db } from "../db";
import { groups, items, kinds, patches, romFiles, saves } from "../db/schema";
import { computeRomHashes } from "./hashes";
import { detectPatchFormat } from "./patcher";
import { getAppSettingsData } from "./settings";
import {
  getRomLibraryRoot,
  libraryStoragePath,
  setRomLibraryRoot,
} from "./storage";

const SKIP_EXTENSIONS = new Set([
  ".txt",
  ".nfo",
  ".jpg",
  ".jpeg",
  ".png",
  ".gif",
  ".webp",
  ".bmp",
  ".md",
  ".url",
  ".html",
  ".htm",
  ".xml",
  ".json",
  ".ds_store",
]);

/** Reserved subfolders under each console dir (not ROMs). */
const META_FOLDERS = new Set(["saves", "hacks"]);

let scanning = false;

function titleFromFilename(filename: string): string {
  return parseRomFilename(filename).title;
}

function normalizeMatchKey(value: string): string {
  return value.trim().toLowerCase().replace(/\s+/g, " ");
}

function resolveFolderToSlug(folderName: string): string | null {
  const key = folderName.trim().toLowerCase();
  if (!key || key.startsWith(".")) return null;
  if (META_FOLDERS.has(key)) return null;
  if (ROM_LIBRARY_FOLDER_ALIASES[key]) return ROM_LIBRARY_FOLDER_ALIASES[key]!;
  if (DEFAULT_GROUPS.some((g) => g.slug === key)) return key;
  if (ROM_LIBRARY_AUTO_GROUPS.some((g) => g.slug === key)) return key;
  return null;
}

function detectSaveFormat(filename: string): "sram" | null {
  const ext = extname(filename).toLowerCase();
  if (ext === ".srm" || ext === ".sav") return "sram";
  return null;
}

async function ensureGameKindId(): Promise<number | null> {
  const [gameKind] = await db.select().from(kinds).where(eq(kinds.slug, "game")).limit(1);
  return gameKind?.id ?? null;
}

async function ensureGroupForSlug(slug: string): Promise<number | null> {
  const [existing] = await db.select().from(groups).where(eq(groups.slug, slug)).limit(1);
  if (existing) return existing.id;

  const kindId = await ensureGameKindId();
  if (!kindId) return null;

  const auto = ROM_LIBRARY_AUTO_GROUPS.find((g) => g.slug === slug);
  const seeded = DEFAULT_GROUPS.find((g) => g.slug === slug);
  const name = auto?.name ?? seeded?.name ?? slug;
  const emulatorCore = auto?.emulatorCore ?? seeded?.emulatorCore ?? null;

  const [created] = await db
    .insert(groups)
    .values({
      name,
      slug,
      emulatorCore,
      kindId,
    })
    .returning();

  return created?.id ?? null;
}

/** Map normalized ROM basename → itemId for items in a group. */
async function buildRomBasenameIndex(groupId: number): Promise<Map<string, number>> {
  const rows = await db
    .select({
      itemId: romFiles.itemId,
      originalFilename: romFiles.originalFilename,
      title: items.title,
    })
    .from(romFiles)
    .innerJoin(items, eq(items.id, romFiles.itemId))
    .where(eq(items.groupId, groupId));

  const map = new Map<string, number>();
  for (const row of rows) {
    const parsed = parseRomFilename(row.originalFilename);
    const rawBase = basename(row.originalFilename, extname(row.originalFilename));
    for (const key of [
      normalizeMatchKey(parsed.title),
      normalizeMatchKey(rawBase),
      normalizeMatchKey(row.title),
    ]) {
      if (key && !map.has(key)) map.set(key, row.itemId);
    }
  }
  return map;
}

type SideFile = {
  absolute: string;
  rel: string;
  fileName: string;
  matchKey: string;
};

/**
 * Collect files from `saves/` or `hacks/`:
 * - flat: `saves/Game.srm` → matchKey = Game
 * - nested: `saves/Game/slot.srm` → matchKey = Game
 */
function collectSideFiles(
  consoleFolder: string,
  metaDirName: string,
  metaDirPath: string,
): SideFile[] {
  const out: SideFile[] = [];
  if (!existsSync(metaDirPath)) return out;

  let entries: string[];
  try {
    entries = readdirSync(metaDirPath);
  } catch {
    return out;
  }

  for (const entry of entries) {
    if (entry.startsWith(".")) continue;
    const absolute = join(metaDirPath, entry);
    let st;
    try {
      st = statSync(absolute);
    } catch {
      continue;
    }

    if (st.isFile()) {
      const ext = extname(entry).toLowerCase();
      if (SKIP_EXTENSIONS.has(ext)) continue;
      out.push({
        absolute,
        rel: `${consoleFolder}/${metaDirName}/${entry}`.replace(/\\/g, "/"),
        fileName: entry,
        matchKey: normalizeMatchKey(titleFromFilename(entry)),
      });
      continue;
    }

    if (!st.isDirectory()) continue;

    const gameKey = normalizeMatchKey(entry);
    let nested: string[];
    try {
      nested = readdirSync(absolute);
    } catch {
      continue;
    }
    for (const fileName of nested) {
      if (fileName.startsWith(".")) continue;
      const nestedAbs = join(absolute, fileName);
      try {
        if (!statSync(nestedAbs).isFile()) continue;
      } catch {
        continue;
      }
      const ext = extname(fileName).toLowerCase();
      if (SKIP_EXTENSIONS.has(ext)) continue;
      out.push({
        absolute: nestedAbs,
        rel: `${consoleFolder}/${metaDirName}/${entry}/${fileName}`.replace(/\\/g, "/"),
        fileName,
        matchKey: gameKey,
      });
    }
  }

  return out;
}

async function importSavesForConsole(
  consoleFolder: string,
  folderPath: string,
  index: Map<string, number>,
  result: RomLibraryScanResult,
) {
  const savesDir = join(folderPath, "saves");
  for (const file of collectSideFiles(consoleFolder, "saves", savesDir)) {
    const storagePath = libraryStoragePath(file.rel);
    const [existing] = await db
      .select()
      .from(saves)
      .where(eq(saves.storagePath, storagePath))
      .limit(1);
    if (existing) {
      result.skipped += 1;
      continue;
    }

    const format = detectSaveFormat(file.fileName);
    if (!format) {
      result.errors.push(`${file.rel}: unsupported save format (use .srm / .sav)`);
      continue;
    }

    const itemId = index.get(file.matchKey);
    if (!itemId) {
      result.errors.push(`${file.rel}: no matching ROM for "${file.matchKey}"`);
      continue;
    }

    try {
      const size = statSync(file.absolute).size;
      if (!size) {
        result.errors.push(`${file.rel}: empty file`);
        continue;
      }
      await db.insert(saves).values({
        itemId,
        name: titleFromFilename(file.fileName),
        format,
        storagePath,
        originalFilename: file.fileName,
        size,
      });
      result.created += 1;
    } catch (err) {
      result.errors.push(
        `${file.rel}: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
  }
}

async function importHacksForConsole(
  consoleFolder: string,
  folderPath: string,
  index: Map<string, number>,
  result: RomLibraryScanResult,
) {
  const hacksDir = join(folderPath, "hacks");
  for (const file of collectSideFiles(consoleFolder, "hacks", hacksDir)) {
    const storagePath = libraryStoragePath(file.rel);
    const [existing] = await db
      .select()
      .from(patches)
      .where(eq(patches.storagePath, storagePath))
      .limit(1);
    if (existing) {
      result.skipped += 1;
      continue;
    }

    const format = detectPatchFormat(file.fileName);
    if (!format) {
      result.errors.push(`${file.rel}: unsupported patch format (use .ips / .bps)`);
      continue;
    }

    const itemId = index.get(file.matchKey);
    if (!itemId) {
      result.errors.push(`${file.rel}: no matching ROM for "${file.matchKey}"`);
      continue;
    }

    try {
      await db.insert(patches).values({
        itemId,
        name: titleFromFilename(file.fileName),
        format,
        storagePath,
        originalFilename: file.fileName,
      });
      result.created += 1;
    } catch (err) {
      result.errors.push(
        `${file.rel}: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
  }
}

/** Resolve effective library root from settings + env and cache it for path resolution. */
export async function syncRomLibraryRoot(): Promise<{
  root: string | null;
  enabled: boolean;
}> {
  const settings = await getAppSettingsData();
  const fromSettings = settings.romLibrary.path?.trim() || "";
  const fromEnv = process.env.ROMS_DIR?.trim() || "";
  const root = fromSettings || fromEnv || null;
  setRomLibraryRoot(root);
  return {
    root,
    enabled: settings.romLibrary.enabled !== false,
  };
}

export async function runRomLibraryScan(): Promise<RomLibraryScanResult> {
  if (scanning) {
    return {
      created: 0,
      skipped: 0,
      errors: ["Scan already in progress"],
      root: getRomLibraryRoot(),
    };
  }

  scanning = true;
  const result: RomLibraryScanResult = {
    created: 0,
    skipped: 0,
    errors: [],
    root: null,
  };

  try {
    const { root, enabled } = await syncRomLibraryRoot();
    result.root = root;

    if (!enabled) {
      return result;
    }
    if (!root) {
      return result;
    }
    if (!existsSync(root)) {
      result.errors.push(`ROM library path does not exist: ${root}`);
      return result;
    }

    const kindId = await ensureGameKindId();
    if (!kindId) {
      result.errors.push("Game kind not found");
      return result;
    }

    let entries: string[];
    try {
      entries = readdirSync(root);
    } catch (err) {
      result.errors.push(
        `Cannot read ROM library: ${err instanceof Error ? err.message : String(err)}`,
      );
      return result;
    }

    for (const folderName of entries) {
      const folderPath = join(root, folderName);
      let isDir = false;
      try {
        isDir = statSync(folderPath).isDirectory();
      } catch {
        continue;
      }
      if (!isDir) continue;

      const slug = resolveFolderToSlug(folderName);
      if (!slug) {
        if (!META_FOLDERS.has(folderName.toLowerCase())) {
          console.log(`[rom-library] skip unknown folder: ${folderName}`);
        }
        continue;
      }

      const groupId = await ensureGroupForSlug(slug);
      if (!groupId) {
        result.errors.push(`Could not resolve group for folder ${folderName} → ${slug}`);
        continue;
      }

      let files: string[];
      try {
        files = readdirSync(folderPath);
      } catch (err) {
        result.errors.push(
          `Cannot read ${folderName}: ${err instanceof Error ? err.message : String(err)}`,
        );
        continue;
      }

      for (const fileName of files) {
        if (fileName.startsWith(".")) continue;
        if (META_FOLDERS.has(fileName.toLowerCase())) continue;

        const ext = extname(fileName).toLowerCase();
        if (SKIP_EXTENSIONS.has(ext)) continue;

        const absolute = join(folderPath, fileName);
        try {
          if (!statSync(absolute).isFile()) continue;
        } catch {
          continue;
        }

        const rel = `${folderName}/${fileName}`.replace(/\\/g, "/");
        const storagePath = libraryStoragePath(rel);

        const [existingRom] = await db
          .select()
          .from(romFiles)
          .where(eq(romFiles.storagePath, storagePath))
          .limit(1);

        if (existingRom) {
          result.skipped += 1;
          continue;
        }

        try {
          const buffer = readFileSync(absolute);
          const hashes = computeRomHashes(buffer);
          const { title, region } = parseRomFilename(fileName);
          const now = new Date().toISOString();

          const [created] = await db
            .insert(items)
            .values({
              title,
              groupId,
              kindId,
              isOwned: false,
              region,
              currency: null,
              condition: null,
              isPirate: false,
              updatedAt: now,
            })
            .returning();

          if (!created) {
            result.errors.push(`Failed to create item for ${rel}`);
            continue;
          }

          await db.insert(romFiles).values({
            itemId: created.id,
            storagePath,
            originalFilename: fileName,
            ...hashes,
          });

          result.created += 1;
        } catch (err) {
          result.errors.push(
            `${rel}: ${err instanceof Error ? err.message : String(err)}`,
          );
        }
      }

      // After ROMs: attach saves/ and hacks/ by matching basename / subfolder name.
      const index = await buildRomBasenameIndex(groupId);
      await importSavesForConsole(folderName, folderPath, index, result);
      await importHacksForConsole(folderName, folderPath, index, result);
    }

    if (result.created > 0 || result.errors.length > 0) {
      console.log(
        `[rom-library] scan done: created=${result.created} skipped=${result.skipped} errors=${result.errors.length}`,
      );
    }

    return result;
  } finally {
    scanning = false;
  }
}

const SCAN_INTERVAL_MS = 60_000;

/** Start initial + periodic library scans. Idempotent. */
export function startRomLibraryWatcher() {
  void runRomLibraryScan().catch((err) => {
    console.error("[rom-library] initial scan failed:", err);
  });

  setInterval(() => {
    void runRomLibraryScan().catch((err) => {
      console.error("[rom-library] periodic scan failed:", err);
    });
  }, SCAN_INTERVAL_MS);
}
