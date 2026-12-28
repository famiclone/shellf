import { Hono } from "hono";
import { cors } from "hono/cors";
import { logger } from "hono/logger";
import { runMigrations } from "./db";
import { startRomLibraryWatcher } from "./lib/rom-library";
import { startScrapeQueueWorker } from "./lib/scrape-queue";
import { ensureDataDirs } from "./lib/storage";
import { localizeAllRemoteScrapedMedia } from "./routes/items/scrape";
import { groupRoutes } from "./routes/groups";
import { importQueueRoutes } from "./routes/import-queue";
import { itemRoutes } from "./routes/items";
import { bulkImportRoutes } from "./routes/items/bulk-import";
import { kindRoutes } from "./routes/kinds";
import { settingsRoutes } from "./routes/settings";
import { tagRoutes } from "./routes/tags";

ensureDataDirs();
runMigrations();
if (process.env.NODE_ENV !== "test") {
  startRomLibraryWatcher();
  void startScrapeQueueWorker();
  void localizeAllRemoteScrapedMedia().catch((err) => {
    console.warn(
      "[scraped-media] Startup backfill failed:",
      err instanceof Error ? err.message : err,
    );
  });
}

export const app = new Hono();

app.use("*", logger());
app.use(
  "*",
  cors({
    origin: "*",
    allowMethods: ["GET", "POST", "PATCH", "DELETE", "OPTIONS"],
  }),
);

app.get("/health", (c) => c.json({ status: "ok" }));

app.route("/api/kinds", kindRoutes);
app.route("/api/groups", groupRoutes);
app.route("/api/tags", tagRoutes);
app.route("/api/items", itemRoutes);
app.route("/api/roms/bulk", bulkImportRoutes);
app.route("/api/import-queue", importQueueRoutes);
app.route("/api/settings", settingsRoutes);

/** @deprecated Prefer /api/groups */
app.route("/api/platforms", groupRoutes);
/** @deprecated Prefer /api/items */
app.route("/api/games", itemRoutes);

const port = Number(process.env.PORT ?? 3100);
if (process.env.NODE_ENV !== "test") {
  console.log(`Shellf API running on http://localhost:${port}`);
}

export default {
  port,
  fetch: app.fetch,
};
