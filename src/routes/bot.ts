import { zValidator } from "@hono/zod-validator";
import { and, eq, inArray, sql } from "drizzle-orm";
import { Hono } from "hono";
import { z } from "zod";
import { type Db, schema, withDb } from "../db";
import type { Bindings } from "../env";
import { requireBotKey } from "../lib/auth";
import { buildDiscordAvatarUrl } from "../lib/discord";
import { NotFoundError } from "../lib/errors";
import { getPeriodKey, type PeriodType } from "../lib/stats";
import "../types";

const botRoute = new Hono<{ Bindings: Bindings }>();

botRoute.use("*", requireBotKey);

async function getUserPeriodStat(
    db: Db,
    userId: string,
    periodType: PeriodType,
    periodKey: string,
): Promise<{ periodKey: string; watchSeconds: number; rank: number | null }> {
    const stat = await db
        .select()
        .from(schema.userWatchStats)
        .where(
            and(
                eq(schema.userWatchStats.discordId, userId),
                eq(schema.userWatchStats.periodType, periodType),
                eq(schema.userWatchStats.periodKey, periodKey),
            ),
        )
        .limit(1);

    const watchSeconds = stat[0]?.watchSeconds ?? 0;

    let rank: number | null = null;
    if (watchSeconds > 0) {
        const rankResult = await db
            .select({ count: sql<number>`count(*)::int` })
            .from(schema.userWatchStats)
            .innerJoin(
                schema.users,
                eq(schema.userWatchStats.discordId, schema.users.discordId),
            )
            .where(
                and(
                    eq(schema.userWatchStats.periodType, periodType),
                    eq(schema.userWatchStats.periodKey, periodKey),
                    eq(schema.users.leaderboardOptIn, true),
                    eq(schema.users.isGuildMember, true),
                    sql`${schema.userWatchStats.watchSeconds} > ${watchSeconds}`,
                ),
            );
        rank = Number(rankResult[0]?.count ?? 0) + 1;
    }

    return { periodKey, watchSeconds, rank };
}

const memberSyncSchema = z.object({
    discordId: z.string().min(1),
    isGuildMember: z.boolean(),
    username: z.string().optional(),
    globalName: z.string().nullable().optional(),
    avatarHash: z.string().nullable().optional(),
});

botRoute.get("/users/:discordId/stats", async (c) => {
    const discordId = c.req.param("discordId");
    const env = c.env;

    const result = await withDb(env, async (db: Db) => {
        const user = await db
            .select()
            .from(schema.users)
            .where(eq(schema.users.discordId, discordId))
            .limit(1);

        const u = user.at(0);
        if (!u) {
            throw new NotFoundError("User has never linked AniKehai");
        }

        const now = new Date();

        const dailyKey = getPeriodKey("daily", now);
        const weeklyKey = getPeriodKey("weekly", now);
        const monthlyKey = getPeriodKey("monthly", now);

        const [daily, weekly, monthly, allTime] = await Promise.all([
            getUserPeriodStat(db, discordId, "daily", dailyKey),
            getUserPeriodStat(db, discordId, "weekly", weeklyKey),
            getUserPeriodStat(db, discordId, "monthly", monthlyKey),
            getUserPeriodStat(db, discordId, "all_time", "all_time"),
        ]);

        const avatarUrl = buildDiscordAvatarUrl(discordId, u.avatarHash);

        return {
            user: {
                discordId: u.discordId,
                username: u.username,
                globalName: u.globalName,
                avatarUrl,
            },
            isGuildMember: u.isGuildMember,
            leaderboardOptIn: u.leaderboardOptIn,
            stats: { daily, weekly, monthly, allTime },
        };
    });

    return c.json(result);
});

botRoute.post(
    "/members/sync",
    zValidator("json", memberSyncSchema),
    async (c) => {
        const { discordId, isGuildMember, username, globalName, avatarHash } =
            c.req.valid("json");
        const env = c.env;

        await withDb(env, async (db: Db) => {
            const existing = await db
                .select()
                .from(schema.users)
                .where(eq(schema.users.discordId, discordId))
                .limit(1);

            const now = new Date();

            if (existing.length > 0) {
                await db
                    .update(schema.users)
                    .set({
                        isGuildMember,
                        guildCheckedAt: now,
                        updatedAt: now,
                        ...(username !== undefined && { username }),
                        ...(globalName !== undefined && { globalName }),
                        ...(avatarHash !== undefined && { avatarHash }),
                    })
                    .where(eq(schema.users.discordId, discordId));
            } else {
                await db.insert(schema.users).values({
                    discordId,
                    username: username ?? "unknown",
                    globalName,
                    avatarHash,
                    isGuildMember,
                    guildCheckedAt: now,
                });
            }
        });

        return c.json({ success: true });
    },
);

const reconcileSchema = z.object({
    memberIds: z.array(z.string()).min(1),
});

botRoute.get("/members/watch-time", async (c) => {
    const env = c.env;

    const members = await withDb(env, async (db: Db) => {
        const users = await db
            .select({
                discordId: schema.users.discordId,
            })
            .from(schema.users)
            .where(
                and(
                    eq(schema.users.isGuildMember, true),
                    eq(schema.users.leaderboardOptIn, true),
                ),
            );

        const userIds = users.map((u) => u.discordId);

        if (userIds.length === 0) {
            return [];
        }

        const stats = await db
            .select({
                discordId: schema.userWatchStats.discordId,
                watchSeconds: schema.userWatchStats.watchSeconds,
            })
            .from(schema.userWatchStats)
            .where(
                and(
                    eq(schema.userWatchStats.periodType, "all_time"),
                    eq(schema.userWatchStats.periodKey, "all_time"),
                    inArray(schema.userWatchStats.discordId, userIds),
                ),
            );

        const statsMap = new Map(
            stats.map((s) => [s.discordId, s.watchSeconds]),
        );

        return userIds.map((discordId) => ({
            discordId,
            allTimeWatchSeconds: statsMap.get(discordId) ?? 0,
        }));
    });

    return c.json({ members });
});

botRoute.post(
    "/members/reconcile",
    zValidator("json", reconcileSchema),
    async (c) => {
        const { memberIds } = c.req.valid("json");
        const env = c.env;

        await withDb(env, async (db: Db) => {
            const now = new Date();

            await db
                .update(schema.users)
                .set({
                    isGuildMember: true,
                    guildCheckedAt: now,
                    updatedAt: now,
                })
                .where(inArray(schema.users.discordId, memberIds));

            const allUsers = await db
                .select({ discordId: schema.users.discordId })
                .from(schema.users);
            const nonMemberIds = allUsers
                .map((u) => u.discordId)
                .filter((id) => !memberIds.includes(id));

            if (nonMemberIds.length > 0) {
                await db
                    .update(schema.users)
                    .set({
                        isGuildMember: false,
                        guildCheckedAt: now,
                        updatedAt: now,
                    })
                    .where(inArray(schema.users.discordId, nonMemberIds));
            }
        });

        return c.json({ success: true, updated: memberIds.length });
    },
);

export default botRoute;
