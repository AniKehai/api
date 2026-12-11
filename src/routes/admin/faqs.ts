import { eq } from "drizzle-orm";
import { Hono } from "hono";
import { withDb } from "../../db";
import { faqs } from "../../db/schema";
import type { Bindings } from "../../env";
import { faqInput, readBody, requireRow, rowId } from "./input";

const routes = new Hono<{ Bindings: Bindings }>();
routes.post("/", async (c) => {
    const data = await readBody(c, faqInput);
    const [faq] = await withDb(c.env, (db) =>
        db.insert(faqs).values(data).returning(),
    );
    return c.json({ faq }, 201);
});
routes.put("/:id", async (c) => {
    const id = rowId.parse(c.req.param("id"));
    const data = await readBody(c, faqInput);
    const rows = await withDb(c.env, (db) =>
        db.update(faqs).set(data).where(eq(faqs.id, id)).returning(),
    );
    return c.json({ faq: requireRow(rows, "Faq") });
});
routes.delete("/:id", async (c) => {
    const id = rowId.parse(c.req.param("id"));
    const rows = await withDb(c.env, (db) =>
        db.delete(faqs).where(eq(faqs.id, id)).returning({ id: faqs.id }),
    );
    requireRow(rows, "Faq");
    return c.json({ ok: true });
});
export default routes;
