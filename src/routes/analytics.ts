import { zValidator } from "@hono/zod-validator";
import { gte, sql } from "drizzle-orm";
import type { Context } from "hono";
import { Hono } from "hono";
import { z } from "zod";
import { type Db, schema, withDb } from "../db";
import type { Bindings } from "../env";
import { createRateLimiter } from "../lib/errors";
import { getDailyKey } from "../lib/stats";

const analyticsRoute = new Hono<{ Bindings: Bindings }>();

const pingSchema = z.object({
    installId: z.string().uuid(),
    browser: z.string().max(64).optional(),
    extensionVersion: z.string().max(32).optional(),
    os: z.string().max(64).optional(),
    site: z.string().max(256).optional(),
});

const rateLimiter = createRateLimiter(
    60,
    60_000,
    (c: Context) => c.req.header("CF-Connecting-IP") ?? "unknown",
);

analyticsRoute.post(
    "/ping",
    rateLimiter,
    zValidator("json", pingSchema),
    async (c) => {
        const { installId, browser, extensionVersion, os, site } =
            c.req.valid("json");
        const env = c.env;
        const now = new Date();
        const today = getDailyKey(now);

        await withDb(env, async (db: Db) => {
            await db
                .insert(schema.installHeartbeats)
                .values({
                    installId,
                    browser,
                    extensionVersion,
                    os,
                    lastSite: site,
                    lastSeenAt: now,
                })
                .onConflictDoUpdate({
                    target: schema.installHeartbeats.installId,
                    set: {
                        browser,
                        extensionVersion,
                        os,
                        lastSite: site,
                        lastSeenAt: now,
                    },
                });

            await db
                .insert(schema.dailyActiveInstalls)
                .values({ installId, dateUtc: today })
                .onConflictDoNothing();
        });

        return c.body(null, 204);
    },
);

export async function getPublicStatsHandler(
    c: Context<{ Bindings: Bindings }>,
) {
    const env = c.env;

    const data = await withDb(env, async (db: Db) => {
        const today = getDailyKey(new Date());
        const weekAgo = new Date();
        weekAgo.setUTCDate(weekAgo.getUTCDate() - 6);
        const weekAgoKey = getDailyKey(weekAgo);

        const [totals] = await db
            .select({
                dailyActiveUsers: sql<number>`count(*) filter (where ${schema.dailyActiveInstalls.dateUtc} = ${today})::int`,
                weeklyActiveUsers: sql<number>`count(distinct ${schema.dailyActiveInstalls.installId})::int`,
            })
            .from(schema.dailyActiveInstalls)
            .where(gte(schema.dailyActiveInstalls.dateUtc, weekAgoKey));
        return totals;
    });

    c.header("Cache-Control", "public, max-age=60");
    return c.json(data);
}

export default analyticsRoute;
