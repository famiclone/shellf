import { Database } from "bun:sqlite";
import { eq } from "drizzle-orm";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "bun:test";
import { Hono } from "hono";

process.env.DATABASE_URL = ":memory:";

const { WORKSPACE_ROOT } = await import("../../lib/config");
const { db, runMigrations } = await import("../../db");
const { groups, kinds } = await import("../../db/schema");
const { itemRoutes } = await import("../items");

runMigrations();

await db
  .insert(kinds)
  .values({
    slug: "game",
    name: "Game",
    isSystem: true,
    features: { emulator: true, rom: true, patches: true, saves: true, scrape: true },
  })
  .onConflictDoNothing();

const [gameKind] = await db.select().from(kinds).where(eq(kinds.slug, "game"));
await db
  .insert(groups)
  .values({
    name: "Family Computer",
    slug: "famicom",
    kindId: gameKind!.id,
    emulatorCore: "nes",
  })
  .onConflictDoNothing();
const [famicomGroup] = await db
  .select()
  .from(groups)
  .where(eq(groups.slug, "famicom"));

const app = new Hono();
app.route("/api/items", itemRoutes);

describe("Digital-First Item Model (isOwned) & Migration", () => {
  it("creates digital items with isOwned=false and null physical defaults, and toggles isOwned non-destructively", async () => {
    const createRes = await app.request("/api/items", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        groupId: famicomGroup!.id,
        title: "Rockman 2",
        region: "NTSC-J",
      }),
    });
    expect(createRes.status).toBe(201);
    const created = (await createRes.json()) as Record<string, unknown>;
    expect(created.isOwned).toBe(false);
    expect(created.currency).toBeNull();
    expect(created.condition).toBeNull();
    expect(created.purchasePrice).toBeNull();

    // Filter digital-only vs owned
    const digitalList = (await (
      await app.request("/api/items?isOwned=false")
    ).json()) as Array<{ id: number }>;
    expect(digitalList.some((i) => i.id === created.id)).toBe(true);

    const ownedListBefore = (await (
      await app.request("/api/items?isOwned=true")
    ).json()) as Array<{ id: number }>;
    expect(ownedListBefore.some((i) => i.id === created.id)).toBe(false);

    // Toggle isOwned=true and save physical copy details
    const ownRes = await app.request(`/api/items/${created.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        isOwned: true,
        condition: "cib",
        purchasePrice: 1200,
        currency: "UAH",
        catalogId: "HVC-XR",
      }),
    });
    expect(ownRes.status).toBe(200);
    const owned = (await ownRes.json()) as Record<string, unknown>;
    expect(owned.isOwned).toBe(true);
    expect(owned.condition).toBe("cib");
    expect(owned.purchasePrice).toBe(1200);
    expect(owned.catalogId).toBe("HVC-XR");

    const ownedListAfter = (await (
      await app.request("/api/items?isOwned=true")
    ).json()) as Array<{ id: number }>;
    expect(ownedListAfter.some((i) => i.id === created.id)).toBe(true);

    // Toggling isOwned back to false does not wipe physical copy fields in DB
    const unownRes = await app.request(`/api/items/${created.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ isOwned: false }),
    });
    expect(unownRes.status).toBe(200);
    const unowned = (await unownRes.json()) as Record<string, unknown>;
    expect(unowned.isOwned).toBe(false);
    expect(unowned.purchasePrice).toBe(1200);
    expect(unowned.condition).toBe("cib");
    expect(unowned.catalogId).toBe("HVC-XR");
  });

  it("migrates pre-existing items with purchase_price, condition, or catalog_id to is_owned = 1", () => {
    const mem = new Database(":memory:");
    const journalPath = join(
      WORKSPACE_ROOT,
      "apps",
      "backend",
      "drizzle",
      "meta",
      "_journal.json",
    );
    const journal = JSON.parse(readFileSync(journalPath, "utf8")) as {
      entries: Array<{ tag: string }>;
    };

    const runSqlFile = (tag: string) => {
      const sqlText = readFileSync(
        join(WORKSPACE_ROOT, "apps", "backend", "drizzle", `${tag}.sql`),
        "utf8",
      );
      for (const stmt of sqlText.split("--> statement-breakpoint")) {
        if (stmt.trim()) mem.run(stmt);
      }
    };

    for (const entry of journal.entries) {
      if (entry.tag === "0013_digital_first_is_owned") break;
      runSqlFile(entry.tag);
    }

    mem.run(
      `INSERT INTO groups (id, name, slug, kind_id, emulator_core) VALUES (10, 'NES', 'nes', 1, 'nes')`,
    );
    // Row 1: purely digital (no price, no condition, no catalog_id)
    mem.run(
      `INSERT INTO items (id, title, kind_id, group_id) VALUES (1, 'Digital ROM', 1, 10)`,
    );
    // Row 2: has purchase_price
    mem.run(
      `INSERT INTO items (id, title, kind_id, group_id, purchase_price) VALUES (2, 'Priced Cart', 1, 10, 500)`,
    );
    // Row 3: has condition
    mem.run(
      `INSERT INTO items (id, title, kind_id, group_id, condition) VALUES (3, 'Loose Cart', 1, 10, 'loose')`,
    );
    // Row 4: has catalog_id
    mem.run(
      `INSERT INTO items (id, title, kind_id, group_id, catalog_id) VALUES (4, 'Serial Cart', 1, 10, 'HVC-SM')`,
    );

    runSqlFile("0013_digital_first_is_owned");

    const rows = mem
      .query("SELECT id, is_owned FROM items ORDER BY id")
      .all() as Array<{ id: number; is_owned: number }>;

    expect(rows).toEqual([
      { id: 1, is_owned: 0 },
      { id: 2, is_owned: 1 },
      { id: 3, is_owned: 1 },
      { id: 4, is_owned: 1 },
    ]);
    mem.close();
  });
});
