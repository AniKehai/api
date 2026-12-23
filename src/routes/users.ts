import { zValidator } from "@hono/zod-validator";
import { and, eq, sql } from "drizzle-orm";
import { Hono } from "hono";
import { z } from "zod";
import { type Db, schema, withDb } from "../db";
import { getUserStats } from "../db/userStats";
import type { Bindings } from "../env";
import { requireUserJwt } from "../lib/auth";
import { buildDiscordAvatarUrl, checkGuildMembership } from "../lib/discord";
import { NotFoundError } from "../lib/errors";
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
        const users = schema.users;
        const readUser = async () => {
            // Bypass Hyperdrive's read cache after a bot join or leave event.
            const [row] = await db
                .select({
                    user: users,
                    readAt: sql`now()`.as("read_at"),
                    // Keep PostgreSQL precision for the conditional write below.
                    checkedAt: sql<
                        string | null
                    >`${users.guildCheckedAt}::text`.as("checked_at"),
                })
                .from(users)
                .where(eq(users.discordId, userId))
                .limit(1);
            if (!row) throw new NotFoundError("User not found");
            return row;
        };
        const snapshot = await readUser();
        let u = snapshot.user;
        const now = new Date();
        const cutoff = now.getTime() - 15 * 60 * 1000;
        const fresh = u.guildCheckedAt && u.guildCheckedAt.getTime() >= cutoff;

        // Check membership bypasses a cached negative. A recent confirmed
        // join already answers the question, even during a Discord outage.
        if (!fresh || (verify && !u.isGuildMember)) {
            const membership = await checkGuildMembership(
                env.DISCORD_GUILD_ID,
                userId,
                env.DISCORD_BOT_TOKEN,
            );
            if (membership !== null || (verify && u.guildCheckedAt)) {
                // Compare the snapshot before writing. A gateway event may
                // have resolved membership while the REST call was in flight.
                const [updated] = await db
                    .update(users)
                    .set({
                        isGuildMember: membership ?? u.isGuildMember,
                        guildCheckedAt: membership === null ? null : now,
                        updatedAt: now,
                    })
                    .where(
                        and(
                            eq(users.discordId, userId),
                            eq(users.isGuildMember, u.isGuildMember),
                            sql`${users.guildCheckedAt} is not distinct from ${snapshot.checkedAt}::timestamptz`,
                        ),
                    )
                    .returning();
                u = updated ?? (await readUser()).user;
            } else if (verify) {
                u = (await readUser()).user;
            }
            // Null timestamps are picked up by the bot's pending-member job.
            if (
                verify &&
                (!u.guildCheckedAt || u.guildCheckedAt.getTime() < cutoff)
            ) {
                return null;
            }
        }

        if (!u.isGuildMember) {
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
    if (!result) {
        c.header("Retry-After", "30");
        return c.json(
            {
                error: {
                    code: "MEMBERSHIP_UNAVAILABLE",
                    message: "Discord membership could not be verified",
                },
            },
            503,
        );
    }
    return c.json(result);
});

export default usersRoute;
