import { eq } from "drizzle-orm";
import { Hono } from "hono";
import { withDb } from "../../db";
import { changelogs } from "../../db/schema";
import type { Bindings } from "../../env";
import { changelogInput, readBody, requireRow, rowId } from "./input";

const routes = new Hono<{ Bindings: Bindings }>();
routes.post("/", async (c) => {
    const data = await readBody(c, changelogInput);
    const [entry] = await withDb(c.env, (db) =>
        db.insert(changelogs).values(data).returning(),
    );
    return c.json({ entry }, 201);
});
routes.put("/:id", async (c) => {
    const id = rowId.parse(c.req.param("id"));
    const data = await readBody(c, changelogInput);
    const rows = await withDb(c.env, (db) =>
        db
            .update(changelogs)
            .set(data)
            .where(eq(changelogs.id, id))
            .returning(),
    );
    return c.json({ entry: requireRow(rows, "Changelog") });
});
routes.delete("/:id", async (c) => {
    const id = rowId.parse(c.req.param("id"));
    const rows = await withDb(c.env, (db) =>
        db
            .delete(changelogs)
            .where(eq(changelogs.id, id))
            .returning({ id: changelogs.id }),
    );
    requireRow(rows, "Changelog");
    return c.json({ ok: true });
});
export default routes;
