import { zValidator } from "@hono/zod-validator";
import { and, eq, inArray, isNotNull, isNull, sql } from "drizzle-orm";
import { Hono } from "hono";
import { z } from "zod";
import { type Db, schema, withDb } from "../db";
import { getUserStats } from "../db/userStats";
import type { Bindings } from "../env";
import { requireBotKey } from "../lib/auth";
import { buildDiscordAvatarUrl } from "../lib/discord";
import { NotFoundError } from "../lib/errors";
import { acknowledgeTiers, tierWebhookConfigured } from "../lib/tierWebhook";
import "../types";

const botRoute = new Hono<{ Bindings: Bindings }>();

botRoute.use("*", requireBotKey);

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

        const stats = await getUserStats(db, discordId, now);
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
            stats,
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

        const allTimeWatchSeconds = await withDb(env, async (db: Db) => {
            const now = new Date();
            const [saved] = await db
                .insert(schema.users)
                .values({
                    discordId,
                    username: username ?? "unknown",
                    leaderboardOptIn: false,
                    globalName,
                    avatarHash,
                    isGuildMember,
                    guildCheckedAt: now,
                })
                .onConflictDoUpdate({
                    target: schema.users.discordId,
                    set: {
                        isGuildMember,
                        guildCheckedAt: now,
                        updatedAt: now,
                        username,
                        globalName,
                        avatarHash,
                    },
                })
                .returning({ optedIn: schema.users.leaderboardOptIn });
            if (!isGuildMember || !saved?.optedIn) return 0;
            const [total] = await db
                .select({ seconds: schema.userWatchStats.watchSeconds })
                .from(schema.userWatchStats)
                .where(
                    and(
                        eq(schema.userWatchStats.discordId, discordId),
                        eq(schema.userWatchStats.periodType, "all_time"),
                        eq(schema.userWatchStats.periodKey, "all_time"),
                    ),
                )
                .limit(1);
            return total?.seconds ?? 0;
        });

        return c.json({ success: true, allTimeWatchSeconds });
    },
);

// Only retry linked accounts whose last membership check was inconclusive.
const pendingLimit = 50;
botRoute.get("/members/pending", async (c) => {
    c.header("Cache-Control", "private, no-store");
    const data = await withDb(c.env, async (db) => {
        const users = await db
            .select({ discordId: schema.users.discordId })
            .from(schema.users)
            .where(isNull(schema.users.guildCheckedAt))
            .orderBy(schema.users.updatedAt)
            .limit(pendingLimit);
        // Randomize the small pending set so persistent Discord errors cannot
        // starve other members. A volatile query also bypasses Hyperdrive caching.
        const promotions = await db
            .select({
                discordId: schema.users.discordId,
                seconds: schema.users.pendingTierSeconds,
            })
            .from(schema.users)
            .where(
                and(
                    isNotNull(schema.users.pendingTierSeconds),
                    eq(schema.users.leaderboardOptIn, true),
                ),
            )
            .orderBy(sql`random()`)
            .limit(pendingLimit);
        return { ids: users.map((user) => user.discordId), promotions };
    });
    return c.json({
        ...data,
        guild: c.env.DISCORD_GUILD_ID,
        tierWebhookConfigured: tierWebhookConfigured(c.env),
    });
});

botRoute.post(
    "/members/tiers/ack",
    zValidator(
        "json",
        z.object({
            delivered: z
                .array(
                    z.object({
                        discordId: z.string().regex(/^\d{16,20}$/),
                        seconds: z.number().int().min(86400).max(2147483647),
                    }),
                )
                .min(1)
                .max(pendingLimit),
        }),
    ),
    async (c) => {
        await acknowledgeTiers(c.env, c.req.valid("json").delivered);
        return c.json({ success: true });
    },
);

botRoute.post(
    "/members/pending",
    zValidator(
        "json",
        z.object({
            checkedIds: z.array(z.string().min(1)).min(1).max(pendingLimit),
            memberIds: z.array(z.string().min(1)).max(pendingLimit),
        }),
    ),
    async (c) => {
        const { checkedIds, memberIds } = c.req.valid("json");
        const now = new Date();
        // A join/leave event may have resolved a row while Discord was responding.
        await withDb(c.env, (db) =>
            db
                .update(schema.users)
                .set({
                    isGuildMember: inArray(schema.users.discordId, memberIds),
                    guildCheckedAt: now,
                    updatedAt: now,
                })
                .where(
                    and(
                        isNull(schema.users.guildCheckedAt),
                        inArray(schema.users.discordId, checkedIds),
                    ),
                ),
        );
        return c.json({ success: true });
    },
);

const reconcileSchema = z.object({
    memberIds: z.array(z.string()).min(1),
});

botRoute.get("/members/watch-time", async (c) => {
    const env = c.env;

    const members = await withDb(env, async (db: Db) => {
        return db
            .select({
                discordId: schema.users.discordId,
                allTimeWatchSeconds: sql<number>`coalesce(${schema.userWatchStats.watchSeconds}, 0)`,
            })
            .from(schema.users)
            .leftJoin(
                schema.userWatchStats,
                and(
                    eq(schema.userWatchStats.discordId, schema.users.discordId),
                    eq(schema.userWatchStats.periodType, "all_time"),
                    eq(schema.userWatchStats.periodKey, "all_time"),
                ),
            )
            .where(
                and(
                    eq(schema.users.isGuildMember, true),
                    eq(schema.users.leaderboardOptIn, true),
                ),
            );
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

            await db.update(schema.users).set({
                isGuildMember: inArray(schema.users.discordId, memberIds),
                guildCheckedAt: now,
                updatedAt: now,
            });
        });

        return c.json({ success: true, updated: memberIds.length });
    },
);

export default botRoute;
