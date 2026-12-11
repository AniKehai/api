import { createHash, timingSafeEqual } from "node:crypto";
import { Hono } from "hono";
import { HTTPException } from "hono/http-exception";
import { ZodError } from "zod";
import type { Bindings } from "../../env";
import announcement from "./announcement";
import changelogs from "./changelogs";
import faqs from "./faqs";
import sites from "./sites";

const admin = new Hono<{ Bindings: Bindings }>();
const digest = (token: string) => createHash("sha256").update(token).digest();
admin.use("*", async (c, next) => {
    c.header("Cache-Control", "no-store");
    const authorization = c.req.header("Authorization");
    const expected = c.env.ADMIN_API_TOKEN;
    if (
        !expected ||
        !authorization?.startsWith("Bearer ") ||
        !timingSafeEqual(digest(authorization.slice(7)), digest(expected))
    ) {
        return c.json({ error: "Unauthorized" }, 401);
    }
    await next();
});
admin.onError((error, c) => {
    c.header("Cache-Control", "no-store");
    if (error instanceof ZodError) {
        const issue = error.issues[0];
        return c.json(
            {
                error: [issue?.path.join("."), issue?.message]
                    .filter(Boolean)
                    .join(": "),
            },
            400,
        );
    }
    if (error instanceof HTTPException)
        return c.json({ error: error.message }, error.status);
    if (
        error.cause &&
        typeof error.cause === "object" &&
        "code" in error.cause &&
        error.cause.code === "23505"
    )
        return c.json(
            { error: "An entry with this value already exists" },
            409,
        );
    console.error("Admin request failed", c.req.method, c.req.path);
    return c.json({ error: "Could not complete the admin request" }, 500);
});
admin.route("/changelogs", changelogs);
admin.route("/faqs", faqs);
admin.route("/sites", sites);
admin.route("/announcement", announcement);
admin.all("*", (c) => c.json({ error: "Admin route not found" }, 404));
export default admin;
