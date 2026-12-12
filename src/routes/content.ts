import { asc, eq, sql } from "drizzle-orm";
import { Hono } from "hono";
import { schema, withDb } from "../db";
import type { Bindings } from "../env";

// Hyperdrive can reuse SELECT results after writes. A statement-time value
// keeps these reads fresh. The website owns the invalidatable content cache.
const readAt = sql`now()`.as("read_at");
const content = new Hono<{ Bindings: Bindings }>();
// Retired endpoint. Older versions retry the same queue every five minutes on
// any failure. Acknowledge without reading, storing or forwarding the body.
content.post("/telemetry/ingest", (c) => c.body(null, 204));

content.get("/sites", async (c) => {
    const sites = await withDb(c.env, (db) =>
        db
            .select({ item: schema.sites, readAt })
            .from(schema.sites)
            .orderBy(asc(schema.sites.key)),
    );
    return c.json({ sites: sites.map((row) => row.item) }, 200, {
        "Cache-Control": "public, max-age=300",
    });
});
content.get("/faqs", async (c) => {
    const faqs = await withDb(c.env, (db) =>
        db
            .select({ item: schema.faqs, readAt })
            .from(schema.faqs)
            .orderBy(asc(schema.faqs.sortOrder), asc(schema.faqs.id)),
    );
    return c.json({ faqs: faqs.map((row) => row.item) }, 200, {
        "Cache-Control": "public, max-age=300",
    });
});
content.get("/announcement", async (c) => {
    const [announcement] = await withDb(c.env, (db) =>
        db
            .select({ item: schema.announcement, readAt })
            .from(schema.announcement)
            .where(eq(schema.announcement.active, true))
            .limit(1),
    );
    return c.json({ announcement: announcement?.item ?? null }, 200, {
        "Cache-Control": "public, max-age=60",
    });
});
export default content;
