import { zValidator } from "@hono/zod-validator";
import { and, eq, sql } from "drizzle-orm";
import { Hono } from "hono";
import { z } from "zod";
import { schema, withDb } from "../db";
import type { Bindings } from "../env";
import { requireUserJwt } from "../lib/auth";
import { BadRequestError } from "../lib/errors";
import { userLimit } from "../lib/limits";
import { getPeriodKey, type PeriodType } from "../lib/stats";
import {
    acknowledgeTiers,
    crossedTier,
    notifyTier,
    tierProgress,
} from "../lib/tierWebhook";
import "../types";

const watchTimeRoute = new Hono<{ Bindings: Bindings }>();

const legacySync = z
    .object({
        deltaSeconds: z.number().int().min(1).max(180),
        site: z.string().min(1).max(256),
    })
    .strict();
const syncSchema = z.union([
    legacySync.extend({
        deltaSeconds: z.number().int().min(1).max(900),
        streamId: z.uuid(),
        sequence: z.number().int().positive().max(2147483647),
    }),
    legacySync,
]);

watchTimeRoute.post(
    "/sync",
    requireUserJwt,
    userLimit("watch", 6),
    zValidator("json", syncSchema),
    async (c) => {
        const userId = c.get("userId");
        const input = c.req.valid("json");
        const { deltaSeconds } = input;
        const batch = "streamId" in input ? input : null;
        const env = c.env;

        let promotion = 0;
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

                // The user row lock serializes retries, including simultaneous deliveries.
                if (batch) {
                    const [last] = await tx
                        .select()
                        .from(schema.watchStreams)
                        .where(
                            and(
                                eq(schema.watchStreams.discordId, userId),
                                eq(
                                    schema.watchStreams.streamId,
                                    batch.streamId,
                                ),
                            ),
                        );
                    if (last && batch.sequence <= last.sequence) {
                        return {
                            accepted: true,
                            addedSeconds:
                                batch.sequence === last.sequence
                                    ? last.addedSeconds
                                    : 0,
                            replayed: true,
                        };
                    }
                }
                const now = new Date();
                let cappedDelta = deltaSeconds;

                if (u.lastSyncedAt) {
                    const elapsedMs = now.getTime() - u.lastSyncedAt.getTime();
                    const elapsedSeconds = Math.floor(elapsedMs / 1000);
                    cappedDelta = Math.min(
                        deltaSeconds,
                        elapsedSeconds + 5,
                        batch ? 900 : 180,
                    );
                }

                // A partial acknowledgement would discard the unsent balance.
                if (batch && cappedDelta < deltaSeconds) {
                    return {
                        accepted: false,
                        reason: "wait",
                        retryAfterSeconds: deltaSeconds - cappedDelta,
                    };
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

                const updated = await tx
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
                    })
                    .returning({
                        period: schema.userWatchStats.periodType,
                        seconds: schema.userWatchStats.watchSeconds,
                    });
                const total = updated.find(
                    (row) => row.period === "all_time",
                )?.seconds;
                // Membership snapshots can lag. The bot verifies the live guild member.
                if (total === undefined)
                    throw new Error("Missing all-time total");
                if (crossedTier(total, cappedDelta)) promotion = total;

                await tx
                    .update(schema.users)
                    .set({
                        lastSyncedAt: now,
                        updatedAt: now,
                        // Commit the recovery marker atomically with watch time.
                        pendingTierSeconds: promotion || undefined,
                    })
                    .where(eq(schema.users.discordId, userId));

                if (batch) {
                    const receipt = {
                        sequence: batch.sequence,
                        addedSeconds: cappedDelta,
                    };
                    await tx
                        .insert(schema.watchStreams)
                        .values({
                            discordId: userId,
                            streamId: batch.streamId,
                            ...receipt,
                        })
                        .onConflictDoUpdate({
                            target: [
                                schema.watchStreams.discordId,
                                schema.watchStreams.streamId,
                            ],
                            set: receipt,
                        });
                }
                return {
                    accepted: true,
                    addedSeconds: cappedDelta,
                    tierProgress: tierProgress(total),
                };
            }),
        );

        if (promotion) {
            c.executionCtx.waitUntil(
                notifyTier(env, userId, promotion)
                    .then((delivered) => {
                        if (delivered)
                            return acknowledgeTiers(env, [
                                { discordId: userId, seconds: promotion },
                            ]);
                    })
                    .catch(() =>
                        console.error(
                            "[tiers] Delivery or acknowledgement failed. Promotion remains queued.",
                        ),
                    ),
            );
        }
        return c.json(result);
    },
);

export default watchTimeRoute;
