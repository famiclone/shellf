import { existsSync, readFileSync } from "node:fs";
import { dirname, isAbsolute, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const moduleDir =
  typeof import.meta.dir === "string"
    ? import.meta.dir
    : dirname(fileURLToPath(import.meta.url));

function findRootFrom(startDir: string): string | null {
  let dir = resolve(startDir);
  while (true) {
    if (existsSync(join(dir, "turbo.json"))) {
      return dir;
    }
    const parent = dirname(dir);
    if (parent === dir) return null;
    dir = parent;
  }
}

export function findWorkspaceRoot(startDir: string = moduleDir): string {
  return (
    findRootFrom(startDir) ??
    findRootFrom(process.cwd()) ??
    resolve(process.cwd())
  );
}

function loadRootEnv(rootDir: string) {
  const envFile = join(rootDir, ".env");
  if (!existsSync(envFile)) return;
  try {
    const content = readFileSync(envFile, "utf8");
    for (const rawLine of content.split(/\r?\n/)) {
      const line = rawLine.trim();
      if (!line || line.startsWith("#")) continue;
      const eqIdx = line.indexOf("=");
      if (eqIdx <= 0) continue;
      const key = line.slice(0, eqIdx).trim();
      let value = line.slice(eqIdx + 1).trim();
      if (
        (value.startsWith('"') && value.endsWith('"')) ||
        (value.startsWith("'") && value.endsWith("'"))
      ) {
        value = value.slice(1, -1);
      }
      if (process.env[key] === undefined) {
        process.env[key] = value;
      }
    }
  } catch {
    // ignore unreadable .env
  }
}

export const WORKSPACE_ROOT = findWorkspaceRoot();
loadRootEnv(WORKSPACE_ROOT);

export function resolveWorkspacePath(inputPath: string): string {
  const trimmed = inputPath.trim();
  return isAbsolute(trimmed) ? resolve(trimmed) : resolve(WORKSPACE_ROOT, trimmed);
}

export function getEnvRomsDir(): string | null {
  const raw = process.env.ROMS_DIR?.trim();
  return raw ? resolveWorkspacePath(raw) : null;
}

const rawDataDir = process.env.DATA_DIR?.trim();
export const DATA_DIR = rawDataDir
  ? resolveWorkspacePath(rawDataDir)
  : resolve(WORKSPACE_ROOT, "data");

const rawDatabaseUrl = process.env.DATABASE_URL?.trim().replace(/^file:/, "");
const defaultTestMemory = process.env.NODE_ENV === "test" && !rawDatabaseUrl;
export const DB_PATH = defaultTestMemory
  ? ":memory:"
  : rawDatabaseUrl
    ? rawDatabaseUrl === ":memory:"
      ? ":memory:"
      : resolveWorkspacePath(rawDatabaseUrl)
    : join(DATA_DIR, "shellf.db");

export const ROMS_DIR = getEnvRomsDir();
