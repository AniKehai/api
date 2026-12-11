import { eq } from "drizzle-orm";
import { Hono } from "hono";
import { withDb } from "../../db";
import { sites } from "../../db/schema";
import type { Bindings } from "../../env";
import { readBody, requireRow, siteInput, siteKey } from "./input";

const routes = new Hono<{ Bindings: Bindings }>();
routes.put("/:key", async (c) => {
    const key = siteKey.parse(c.req.param("key"));
    const data = await readBody(c, siteInput);
    const values = { key, ...data };
    const [row] = await withDb(c.env, (db) =>
        db
            .insert(sites)
            .values(values)
            .onConflictDoUpdate({ target: sites.key, set: data })
            .returning(),
    );
    return c.json({ site: row });
});
routes.delete("/:key", async (c) => {
    const key = siteKey.parse(c.req.param("key"));
    const rows = await withDb(c.env, (db) =>
        db
            .delete(sites)
            .where(eq(sites.key, key))
            .returning({ key: sites.key }),
    );
    requireRow(rows, "Site");
    return c.json({ ok: true });
});
export default routes;
