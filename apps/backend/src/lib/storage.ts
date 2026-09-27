import { join, dirname, isAbsolute } from "node:path";
import { mkdirSync, existsSync, rmSync, unlinkSync, readdirSync } from "node:fs";
import { DATA_DIR } from "../lib/config";

const DATA_DIR_ENV = process.env.DATA_DIR ?? DATA_DIR;

/** Prefix for ROM paths that live in the external library (not copied into data/). */
export const LIBRARY_PREFIX = "library:";

/** Cached absolute path to roms root; updated from settings / scan. */
let romLibraryRoot: string | null = null;

export const paths = {
  root: DATA_DIR_ENV,
  roms: join(DATA_DIR_ENV, "roms"),
  media: join(DATA_DIR_ENV, "media"),
  patches: join(DATA_DIR_ENV, "patches"),
  cache: join(DATA_DIR_ENV, "cache", "patched"),
  scrapedCovers: join(DATA_DIR_ENV, "cache", "covers"),
  saves: join(DATA_DIR_ENV, "saves"),
};

export function ensureDataDirs() {
  for (const dir of Object.values(paths)) {
    mkdirSync(dir, { recursive: true });
  }
}

export function setRomLibraryRoot(path: string | null | undefined) {
  const trimmed = path?.trim() || "";
  romLibraryRoot = trimmed || null;
}

export function getRomLibraryRoot(): string | null {
  if (romLibraryRoot) return romLibraryRoot;
  const fromEnv = process.env.ROMS_DIR?.trim();
  return fromEnv || null;
}

export function isLibraryPath(storagePath: string): boolean {
  return storagePath.startsWith(LIBRARY_PREFIX);
}

export function libraryStoragePath(relativePath: string): string {
  return `${LIBRARY_PREFIX}${relativePath.replace(/\\/g, "/")}`;
}

export function romPath(groupId: number, itemId: number, filename: string) {
  return join(paths.roms, String(groupId), String(itemId), filename);
}

export function mediaPath(itemId: number, filename: string) {
  return join(paths.media, String(itemId), filename);
}

export function patchPath(itemId: number, filename: string) {
  return join(paths.patches, String(itemId), filename);
}

export function savePath(itemId: number, filename: string) {
  return join(paths.saves, String(itemId), filename);
}

export function patchedCachePath(itemId: number, patchId: number, ext: string) {
  return join(paths.cache, String(itemId), `${patchId}${ext}`);
}

export function ensureParentDir(filePath: string) {
  mkdirSync(dirname(filePath), { recursive: true });
}

export function relativeToData(absolutePath: string) {
  if (absolutePath.startsWith(DATA_DIR_ENV)) {
    return absolutePath.slice(DATA_DIR_ENV.length + 1);
  }
  return absolutePath;
}

export function resolveFromData(relativePath: string) {
  return join(DATA_DIR_ENV, relativePath);
}

/**
 * Resolve a stored path: `library:rel` under rom library root, else under DATA_DIR.
 */
export function resolveStoragePath(storagePath: string): string {
  if (isLibraryPath(storagePath)) {
    const root = getRomLibraryRoot();
    if (!root) {
      throw new Error("ROM library path is not configured");
    }
    const rel = storagePath.slice(LIBRARY_PREFIX.length);
    if (!rel || rel.includes("..") || isAbsolute(rel)) {
      throw new Error("Invalid library ROM path");
    }
    return join(root, rel);
  }
  return resolveFromData(storagePath);
}

export function fileExists(path: string) {
  return existsSync(path);
}

function safeUnlink(path: string) {
  try {
    if (existsSync(path)) unlinkSync(path);
  } catch {
    // ignore missing or locked files
  }
}

function safeRmDir(path: string) {
  try {
    if (existsSync(path)) rmSync(path, { recursive: true, force: true });
  } catch {
    // ignore missing or locked directories
  }
}

/** Unlink uploaded files only — never delete external library ROMs. */
export function deleteStoredFile(storagePath: string) {
  if (isLibraryPath(storagePath)) return;
  safeUnlink(resolveFromData(storagePath));
}

export function clearPatchedCache(itemId: number) {
  safeRmDir(join(paths.cache, String(itemId)));
}

export function deletePatchCache(itemId: number, patchId: number) {
  const dir = join(paths.cache, String(itemId));
  if (!existsSync(dir)) return;
  for (const name of readdirSync(dir)) {
    if (name.startsWith(String(patchId))) {
      safeUnlink(join(dir, name));
    }
  }
}

export function deleteItemFiles(item: {
  id: number;
  groupId: number;
  romFile?: { storagePath: string } | null;
  mediaAssets?: { storagePath: string }[];
  patches?: { storagePath: string }[];
  saves?: { storagePath: string }[];
}) {
  if (item.romFile && !isLibraryPath(item.romFile.storagePath)) {
    safeUnlink(resolveFromData(item.romFile.storagePath));
  }

  for (const asset of item.mediaAssets ?? []) {
    safeUnlink(resolveFromData(asset.storagePath));
  }

  for (const patch of item.patches ?? []) {
    if (!isLibraryPath(patch.storagePath)) {
      safeUnlink(resolveFromData(patch.storagePath));
    }
  }

  for (const save of item.saves ?? []) {
    if (!isLibraryPath(save.storagePath)) {
      safeUnlink(resolveFromData(save.storagePath));
    }
  }

  safeRmDir(join(paths.media, String(item.id)));
  safeRmDir(join(paths.patches, String(item.id)));
  safeRmDir(join(paths.cache, String(item.id)));
  safeRmDir(join(paths.saves, String(item.id)));
  safeRmDir(join(paths.roms, String(item.groupId), String(item.id)));
}

/** @deprecated Use deleteItemFiles */
export const deleteGameFiles = deleteItemFiles;
