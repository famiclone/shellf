import { Hono } from "hono";
import { resolveImportJobSchema } from "@shellf/shared";
import {
  clearCompletedImportJobs,
  dismissProblemImportJobs,
  getImportQueueStatus,
  resolveImportQueueJob,
} from "../lib/scrape-queue";

export const importQueueRoutes = new Hono();

importQueueRoutes.get("/status", async (c) => {
  const status = await getImportQueueStatus();
  return c.json(status);
});

importQueueRoutes.post("/:jobId/resolve", async (c) => {
  const jobId = Number(c.req.param("jobId"));
  if (!Number.isFinite(jobId) || jobId <= 0) {
    return c.json({ error: "Invalid jobId" }, 400);
  }

  const body = await c.req.json().catch(() => ({}));
  const parsed = resolveImportJobSchema.safeParse(body);
  if (!parsed.success) {
    return c.json({ error: parsed.error.flatten() }, 400);
  }

  try {
    const result = await resolveImportQueueJob(jobId, parsed.data);
    return c.json(result);
  } catch (err) {
    const code = err instanceof Error ? err.message : String(err);
    if (code === "JOB_NOT_FOUND") {
      return c.json({ error: "Import job not found" }, 404);
    }
    if (code === "CONFLICT_TARGET_MISSING" || code === "CONFLICT_TARGET_NOT_FOUND") {
      return c.json({ error: "Conflict target item no longer exists" }, 400);
    }
    throw err;
  }
});

importQueueRoutes.post("/clear-completed", async (c) => {
  const result = await clearCompletedImportJobs();
  return c.json({ ok: true, ...result });
});

importQueueRoutes.post("/dismiss-problems", async (c) => {
  const result = await dismissProblemImportJobs();
  return c.json({ ok: true, ...result });
});
