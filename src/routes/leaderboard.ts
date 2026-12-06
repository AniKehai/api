import { zValidator } from "@hono/zod-validator";
import { and, desc, eq } from "drizzle-orm";
import { Hono } from "hono";
import { z } from "zod";
import { type Db, schema, withDb } from "../db";
import type { Bindings } from "../env";
import { getPeriodKey, type LeaderboardEntry } from "../lib/stats";

const leaderboardRoute = new Hono<{ Bindings: Bindings }>();

const querySchema = z.object({
    period: z
        .enum(["daily", "weekly", "monthly", "all_time"])
        .default("weekly"),
    periodKey: z.string().optional(),
    limit: z.coerce.number().int().min(1).max(20).default(10),
});

leaderboardRoute.get("/", zValidator("query", querySchema), async (c) => {
    const { period, periodKey, limit } = c.req.valid("query");
    const env = c.env;

    const key = periodKey ?? getPeriodKey(period);

    const data = await withDb(env, async (db: Db) => {
        const rows = await db
            .select({
                discordId: schema.userWatchStats.discordId,
                username: schema.users.username,
                globalName: schema.users.globalName,
                avatarHash: schema.users.avatarHash,
                watchSeconds: schema.userWatchStats.watchSeconds,
            })
            .from(schema.userWatchStats)
            .innerJoin(
                schema.users,
                eq(schema.userWatchStats.discordId, schema.users.discordId),
            )
            .where(
                and(
                    eq(schema.userWatchStats.periodType, period),
                    eq(schema.userWatchStats.periodKey, key),
                    eq(schema.users.leaderboardOptIn, true),
                    eq(schema.users.isGuildMember, true),
                ),
            )
            .orderBy(desc(schema.userWatchStats.watchSeconds))
            .limit(limit);

        const entries: LeaderboardEntry[] = rows.map((row, idx) => ({
            discordId: row.discordId,
            username: row.username,
            globalName: row.globalName,
            avatarHash: row.avatarHash,
            watchSeconds: row.watchSeconds,
            rank: idx + 1,
        }));

        return { period, periodKey: key, entries };
    });

    c.header("Cache-Control", "public, max-age=30");
    return c.json(data);
});

export default leaderboardRoute;
