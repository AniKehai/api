import { zValidator } from "@hono/zod-validator";
import { eq } from "drizzle-orm";
import { Hono } from "hono";
import { z } from "zod";
import { type Db, schema, withDb } from "../db";
import { getUserStats } from "../db/userStats";
import type { Bindings } from "../env";
import { requireUserJwt } from "../lib/auth";
import { buildDiscordAvatarUrl, checkGuildMembership } from "../lib/discord";
import { ApiError, NotFoundError } from "../lib/errors";
import { enforce, userLimit } from "../lib/limits";
import { tierProgress } from "../lib/tierWebhook";
import "../types";

const usersRoute = new Hono<{ Bindings: Bindings }>();

const preferencesSchema = z.object({
    leaderboardOptIn: z.boolean(),
});

usersRoute.patch(
    "/me/preferences",
    requireUserJwt,
    userLimit("preferences", 15),
    zValidator("json", preferencesSchema),
    async (c) => {
        const userId = c.get("userId");
        const { leaderboardOptIn } = c.req.valid("json");
        const env = c.env;

        await withDb(env, async (db: Db) => {
            await db
                .update(schema.users)
                .set({
                    leaderboardOptIn,
                    pendingTierSeconds: leaderboardOptIn ? undefined : null,
                    updatedAt: new Date(),
                })
                .where(eq(schema.users.discordId, userId));
        });

        return c.json({ leaderboardOptIn });
    },
);

usersRoute.get("/me/stats", requireUserJwt, async (c) => {
    const userId = c.get("userId");
    const env = c.env;

    const verify = c.req.query("verifyMembership") === "1";
    if (verify) enforce("membership", userId, 3, 30000);
    else enforce("stats", userId, 10);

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
            verify || !u.guildCheckedAt || u.guildCheckedAt < fifteenMinutesAgo;

        let isGuildMember = u.isGuildMember;
        const unavailable = () =>
            new ApiError(
                "MEMBERSHIP_UNAVAILABLE",
                "Discord membership could not be verified",
                503,
            );
        if (verify && !env.DISCORD_GUILD_ID) throw unavailable();
        if (shouldRecheck && env.DISCORD_GUILD_ID) {
            const membership = await checkGuildMembership(
                env.DISCORD_GUILD_ID,
                userId,
                env.DISCORD_BOT_TOKEN,
            );
            if (verify && membership === null) throw unavailable();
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
                user: {
                    discordId: u.discordId,
                    username: u.username,
                    globalName: u.globalName,
                    avatarUrl: buildDiscordAvatarUrl(userId, u.avatarHash),
                },
                inviteUrl: env.DISCORD_INVITE_URL,
            };
        }

        const stats = await getUserStats(db, userId, now);
        const avatarUrl = buildDiscordAvatarUrl(userId, u.avatarHash);

        return {
            isGuildMember: true,
            leaderboardOptIn: u.leaderboardOptIn,
            inviteUrl: null,
            stats,
            tierProgress: tierProgress(stats.allTime.watchSeconds),
            user: {
                discordId: u.discordId,
                username: u.username,
                globalName: u.globalName,
                avatarUrl,
            },
        };
    });

    c.header("Cache-Control", "private, no-store");
    return c.json(result);
});

export default usersRoute;
