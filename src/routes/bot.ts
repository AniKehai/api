import { zValidator } from "@hono/zod-validator";
import { and, eq, inArray, sql } from "drizzle-orm";
import { Hono } from "hono";
import { z } from "zod";
import { type Db, schema, withDb } from "../db";
import { getUserStats } from "../db/userStats";
import type { Bindings } from "../env";
import { requireBotKey } from "../lib/auth";
import { buildDiscordAvatarUrl } from "../lib/discord";
import { NotFoundError } from "../lib/errors";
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
