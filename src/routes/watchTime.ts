import { zValidator } from "@hono/zod-validator";
import { eq, sql } from "drizzle-orm";
import type { Context } from "hono";
import { Hono } from "hono";
import { z } from "zod";
import { schema, withDb } from "../db";
import type { Bindings } from "../env";
import { requireUserJwt } from "../lib/auth";
import { BadRequestError, createRateLimiter } from "../lib/errors";
import { getPeriodKey, type PeriodType } from "../lib/stats";
import "../types";

const watchTimeRoute = new Hono<{ Bindings: Bindings }>();

const syncSchema = z.object({
    deltaSeconds: z.number().int().min(1).max(180),
    site: z.string().min(1).max(256),
});

const rateLimiter = createRateLimiter(30, 60_000, (c: Context) => {
    const userId = c.get("userId");
    return userId ?? c.req.header("CF-Connecting-IP") ?? "unknown";
});

watchTimeRoute.post(
    "/sync",
    requireUserJwt,
    rateLimiter,
    zValidator("json", syncSchema),
    async (c) => {
        const userId = c.get("userId");
        const { deltaSeconds } = c.req.valid("json");
        const env = c.env;

        const result = await withDb(env, (db) =>
            db.transaction(async (tx) => {
                const user = await tx
                    .select()
                    .from(schema.users)
                    .where(eq(schema.users.discordId, userId))
                    .limit(1)
                    .for("update");

                const u = user.at(0);
                if (!u) {
                    throw new BadRequestError("User not found");
                }

                if (!u.leaderboardOptIn) {
                    return { accepted: false, reason: "opted_out" as const };
                }

                const now = new Date();
                let cappedDelta = deltaSeconds;

                if (u.lastSyncedAt) {
                    const elapsedMs = now.getTime() - u.lastSyncedAt.getTime();
                    const elapsedSeconds = Math.floor(elapsedMs / 1000);
                    cappedDelta = Math.min(
                        deltaSeconds,
                        elapsedSeconds + 5,
                        180,
                    );
                }

                if (cappedDelta <= 0) {
                    return { accepted: true, addedSeconds: 0 };
                }

                const dailyKey = getPeriodKey("daily", now);
                const weeklyKey = getPeriodKey("weekly", now);
                const monthlyKey = getPeriodKey("monthly", now);
                const allTimeKey = getPeriodKey("all_time", now);

                const entries: readonly [PeriodType, string][] = [
                    ["daily", dailyKey],
                    ["weekly", weeklyKey],
                    ["monthly", monthlyKey],
                    ["all_time", allTimeKey],
                ] as const;

                await tx
                    .insert(schema.userWatchStats)
                    .values(
                        entries.map(([periodType, periodKey]) => ({
                            discordId: userId,
                            periodType,
                            periodKey,
                            watchSeconds: cappedDelta,
                        })),
                    )
                    .onConflictDoUpdate({
                        target: [
                            schema.userWatchStats.discordId,
                            schema.userWatchStats.periodType,
                            schema.userWatchStats.periodKey,
                        ],
                        set: {
                            watchSeconds: sql`${schema.userWatchStats.watchSeconds} + ${cappedDelta}`,
                            updatedAt: now,
                        },
                    });

                await tx
                    .update(schema.users)
                    .set({ lastSyncedAt: now, updatedAt: now })
                    .where(eq(schema.users.discordId, userId));

                return { accepted: true, addedSeconds: cappedDelta };
            }),
        );

        return c.json(result);
    },
);

export default watchTimeRoute;
