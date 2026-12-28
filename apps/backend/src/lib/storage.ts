import { dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { mkdirSync, existsSync, rmSync, unlinkSync, readdirSync } from "node:fs";
import { DATA_DIR, getEnvRomsDir, resolveWorkspacePath } from "../lib/config";

const DATA_ROOT = resolve(DATA_DIR);

/** Prefix for ROM paths that live in the external library (not copied into data/). */
export const LIBRARY_PREFIX = "library:";

/** Cached absolute path to roms root; updated from settings / scan. */
let romLibraryRoot: string | null = null;

export const paths = {
  root: DATA_ROOT,
  roms: join(DATA_ROOT, "roms"),
  media: join(DATA_ROOT, "media"),
  patches: join(DATA_ROOT, "patches"),
  cache: join(DATA_ROOT, "cache", "patched"),
  scrapedCovers: join(DATA_ROOT, "cache", "covers"),
  saves: join(DATA_ROOT, "saves"),
};

function assertWithinRoot(rootDir: string, candidatePath: string, label: string): string {
  const normalizedRoot = resolve(rootDir);
  const resolvedCandidate = resolve(candidatePath);
  const rel = relative(normalizedRoot, resolvedCandidate);
  if (!rel || rel === ".." || rel.startsWith(`..${sep}`) || isAbsolute(rel)) {
    throw new Error(`Invalid ${label} path: escapes allowed root`);
  }
  return resolvedCandidate;
}

export function ensureDataDirs() {
  for (const dir of Object.values(paths)) {
    mkdirSync(dir, { recursive: true });
  }
}

export function setRomLibraryRoot(path: string | null | undefined) {
  const trimmed = path?.trim() || "";
  romLibraryRoot = trimmed ? resolveWorkspacePath(trimmed) : null;
}

export function getRomLibraryRoot(): string | null {
  if (romLibraryRoot) return romLibraryRoot;
  return getEnvRomsDir();
}

export function isLibraryPath(storagePath: string): boolean {
  return storagePath.startsWith(LIBRARY_PREFIX);
}

export function libraryStoragePath(relativePath: string): string {
  return `${LIBRARY_PREFIX}${relativePath.replace(/\\/g, "/")}`;
}

export function romPath(groupId: number, itemId: number, filename: string) {
  const itemDir = join(paths.roms, String(groupId), String(itemId));
  return assertWithinRoot(itemDir, join(itemDir, filename), "ROM");
}

export function mediaPath(itemId: number, filename: string) {
  const itemDir = join(paths.media, String(itemId));
  return assertWithinRoot(itemDir, join(itemDir, filename), "media");
}

export function patchPath(itemId: number, filename: string) {
  const itemDir = join(paths.patches, String(itemId));
  return assertWithinRoot(itemDir, join(itemDir, filename), "patch");
}

export function savePath(itemId: number, filename: string) {
  const itemDir = join(paths.saves, String(itemId));
  return assertWithinRoot(itemDir, join(itemDir, filename), "save");
}

export function patchedCachePath(itemId: number, patchId: number, ext: string) {
  const itemDir = join(paths.cache, String(itemId));
  return assertWithinRoot(itemDir, join(itemDir, `${patchId}${ext}`), "cache");
}

export function ensureParentDir(filePath: string) {
  mkdirSync(dirname(filePath), { recursive: true });
}

export function relativeToData(targetPath: string): string {
  if (!targetPath || targetPath.includes("\0")) {
    throw new Error("Invalid storage path");
  }
  const normalizedInput = targetPath.replace(/\\/g, "/");
  const resolved = assertWithinRoot(
    paths.root,
    resolve(paths.root, normalizedInput),
    "data",
  );
  return relative(paths.root, resolved).split(sep).join("/");
}

export function resolveFromData(relativePath: string): string {
  if (!relativePath || relativePath.includes("\0")) {
    throw new Error("Invalid storage path");
  }
  const normalizedInput = relativePath.replace(/\\/g, "/");
  if (isAbsolute(normalizedInput)) {
    throw new Error("Invalid data path: expected relative path");
  }
  return assertWithinRoot(paths.root, resolve(paths.root, normalizedInput), "data");
}

/**
 * Resolve a stored path: `library:rel` under rom library root, else under DATA_DIR.
 */
export function resolveStoragePath(storagePath: string): string {
  if (!storagePath || storagePath.includes("\0")) {
    throw new Error("Invalid storage path");
  }
  if (isLibraryPath(storagePath)) {
    const root = getRomLibraryRoot();
    if (!root) {
      throw new Error("ROM library path is not configured");
    }
    const rawRel = storagePath.slice(LIBRARY_PREFIX.length).trim();
    if (!rawRel) {
      throw new Error("Invalid library ROM path");
    }
    const normalizedRel = rawRel.replace(/\\/g, "/");
    if (isAbsolute(normalizedRel)) {
      throw new Error("Invalid library ROM path");
    }
    const normalizedRoot = resolve(root);
    return assertWithinRoot(
      normalizedRoot,
      resolve(normalizedRoot, normalizedRel),
      "library ROM",
    );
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
  safeRmDir(join(paths.scrapedCovers, String(item.id)));
  safeRmDir(join(paths.saves, String(item.id)));
  safeRmDir(join(paths.roms, String(item.groupId), String(item.id)));
}

/** @deprecated Use deleteItemFiles */
export const deleteGameFiles = deleteItemFiles;
