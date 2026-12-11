import { zValidator } from "@hono/zod-validator";
import { eq } from "drizzle-orm";
import { Hono } from "hono";
import { z } from "zod";
import { type Db, schema, withDb } from "../db";
import { getUserStats } from "../db/userStats";
import type { Bindings } from "../env";
import { requireUserJwt } from "../lib/auth";
import { buildDiscordAvatarUrl, checkGuildMembership } from "../lib/discord";
import { NotFoundError } from "../lib/errors";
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
