import { zValidator } from "@hono/zod-validator";
import { and, eq, sql } from "drizzle-orm";
import { Hono } from "hono";
import { z } from "zod";
import { type Db, schema, withDb } from "../db";
import type { Bindings } from "../env";
import { requireUserJwt } from "../lib/auth";
import { buildDiscordAvatarUrl, checkGuildMembership } from "../lib/discord";
import { NotFoundError } from "../lib/errors";
import { getPeriodKey, type PeriodType } from "../lib/stats";
import "../types";

const usersRoute = new Hono<{ Bindings: Bindings }>();

const preferencesSchema = z.object({
    leaderboardOptIn: z.boolean(),
});

usersRoute.patch(
    "/me/preferences",
    requireUserJwt,
    zValidator("json", preferencesSchema),
    async (c) => {
        const userId = c.get("userId");
        const { leaderboardOptIn } = c.req.valid("json");
        const env = c.env;

        await withDb(env, async (db: Db) => {
            await db
                .update(schema.users)
                .set({ leaderboardOptIn, updatedAt: new Date() })
                .where(eq(schema.users.discordId, userId));
        });

        return c.json({ leaderboardOptIn });
    },
);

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

usersRoute.get("/me/stats", requireUserJwt, async (c) => {
    const userId = c.get("userId");
    const env = c.env;

    const result = await withDb(env, async (db: Db) => {
        const user = await db
            .select()
            .from(schema.users)
            .where(eq(schema.users.discordId, userId))
            .limit(1);

        const u = user.at(0);
        if (!u) {
            throw new NotFoundError("User not found");
        }

        const now = new Date();
        const fifteenMinutesAgo = new Date(now.getTime() - 15 * 60 * 1000);
        const shouldRecheck =
            !u.guildCheckedAt || u.guildCheckedAt < fifteenMinutesAgo;

        let isGuildMember = u.isGuildMember;
        if (shouldRecheck && env.DISCORD_GUILD_ID) {
            const membership = await checkGuildMembership(
                env.DISCORD_GUILD_ID,
                userId,
                env.DISCORD_BOT_TOKEN,
            );
            if (membership !== null) {
                isGuildMember = membership;
                await db
                    .update(schema.users)
                    .set({
                        isGuildMember: membership,
                        guildCheckedAt: now,
                        updatedAt: now,
                    })
                    .where(eq(schema.users.discordId, userId));
            }
        }

        if (!isGuildMember) {
            return {
                isGuildMember: false,
                leaderboardOptIn: u.leaderboardOptIn,
                stats: null,
                inviteUrl: env.DISCORD_INVITE_URL,
            };
        }

        const dailyKey = getPeriodKey("daily", now);
        const weeklyKey = getPeriodKey("weekly", now);
        const monthlyKey = getPeriodKey("monthly", now);

        const [daily, weekly, monthly, allTime] = await Promise.all([
            getUserPeriodStat(db, userId, "daily", dailyKey),
            getUserPeriodStat(db, userId, "weekly", weeklyKey),
            getUserPeriodStat(db, userId, "monthly", monthlyKey),
            getUserPeriodStat(db, userId, "all_time", "all_time"),
        ]);

        const avatarUrl = buildDiscordAvatarUrl(userId, u.avatarHash);

        return {
            isGuildMember: true,
            leaderboardOptIn: u.leaderboardOptIn,
            inviteUrl: null,
            stats: { daily, weekly, monthly, allTime },
            user: {
                discordId: u.discordId,
                username: u.username,
                globalName: u.globalName,
                avatarUrl,
            },
        };
    });

    return c.json(result);
});

export default usersRoute;
