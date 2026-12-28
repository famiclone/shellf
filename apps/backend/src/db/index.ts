import { mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { Database } from "bun:sqlite";
import { drizzle } from "drizzle-orm/bun-sqlite";
import { migrate } from "drizzle-orm/bun-sqlite/migrator";
import { DATA_DIR, DB_PATH, WORKSPACE_ROOT } from "../lib/config";
import * as schema from "./schema";

mkdirSync(DATA_DIR, { recursive: true });
if (DB_PATH !== ":memory:") {
  mkdirSync(dirname(DB_PATH), { recursive: true });
}

const sqlite = new Database(DB_PATH);
sqlite.run("PRAGMA journal_mode = WAL");
sqlite.run("PRAGMA foreign_keys = ON");

export const db = drizzle(sqlite, { schema });

export function runMigrations() {
  const migrationsFolder = join(WORKSPACE_ROOT, "apps", "backend", "drizzle");
  migrate(db, { migrationsFolder });
}
