import { eq, sql } from "drizzle-orm";
import { Hono } from "hono";
import { withDb } from "../../db";
import { announcement } from "../../db/schema";
import type { Bindings } from "../../env";
import { announcementInput, readBody } from "./input";

const routes = new Hono<{ Bindings: Bindings }>();
routes.get("/", async (c) => {
    const [row] = await withDb(c.env, (db) =>
        db
            .select({ item: announcement, readAt: sql`now()`.as("read_at") })
            .from(announcement)
            .where(eq(announcement.id, 1)),
    );
    return c.json({ announcement: row?.item ?? null });
});
routes.put("/", async (c) => {
    const data = await readBody(c, announcementInput);
    const values = { id: 1, ...data, updatedAt: new Date() };
    const [row] = await withDb(c.env, (db) =>
        db
            .insert(announcement)
            .values(values)
            .onConflictDoUpdate({ target: announcement.id, set: values })
            .returning(),
    );
    return c.json({ announcement: row });
});
routes.delete("/", async (c) => {
    await withDb(c.env, (db) =>
        db.delete(announcement).where(eq(announcement.id, 1)),
    );
    return c.json({ ok: true });
});
export default routes;
