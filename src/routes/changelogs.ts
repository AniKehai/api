import { zValidator } from "@hono/zod-validator";
import { desc, sql } from "drizzle-orm";
import { Hono } from "hono";
import { etag } from "hono/etag";
import { z } from "zod";
import { type Db, schema, withDb } from "../db";
import type { Bindings } from "../env";
import { requireAdminKey } from "../lib/auth";
import { sendChangelogWebhook } from "../lib/discord";

const changelogsRoute = new Hono<{ Bindings: Bindings }>();

const changesSchema = z.object({
    added: z.array(z.string()).default([]),
    fixed: z.array(z.string()).default([]),
    improved: z.array(z.string()).default([]),
});

const createSchema = z.object({
    version: z.string().min(1).max(32),
    title: z.string().min(1).max(128),
    publishedAt: z.string().datetime().optional(),
    notifyDiscord: z.boolean().default(true),
    changes: changesSchema,
});

const querySchema = z.object({
    limit: z.coerce.number().int().min(1).max(50).default(10),
});

changelogsRoute.get(
    "/",
    etag(),
    zValidator("query", querySchema),
    async (c) => {
        const { limit } = c.req.valid("query");
        const env = c.env;

        const data = await withDb(env, async (db: Db) => {
            const rows = await db
                // Keep content reads fresh after an admin edit, even with Hyperdrive caching.
                .select({
                    item: schema.changelogs,
                    readAt: sql`now()`.as("read_at"),
                })
                .from(schema.changelogs)
                .orderBy(
                    desc(schema.changelogs.publishedAt),
                    desc(schema.changelogs.id),
                )
                .limit(limit);

            return rows.map(({ item: row }) => ({
                id: row.id,
                version: row.version,
                title: row.title,
                publishedAt: row.publishedAt.toISOString(),
                changes: row.changes,
            }));
        });

        c.header("Cache-Control", "public, max-age=300");
        return c.json(data);
    },
);

changelogsRoute.post(
    "/",
    requireAdminKey,
    zValidator("json", createSchema),
    async (c) => {
        const { version, title, publishedAt, notifyDiscord, changes } =
            c.req.valid("json");
        const env = c.env;

        const result = await withDb(env, async (db: Db) => {
            const published = publishedAt ? new Date(publishedAt) : new Date();

            await db
                .insert(schema.changelogs)
                .values({ version, title, publishedAt: published, changes })
                .onConflictDoUpdate({
                    target: schema.changelogs.version,
                    set: { title, publishedAt: published, changes },
                });

            if (notifyDiscord && env.DISCORD_CHANGELOG_WEBHOOK_URL) {
                await sendChangelogWebhook(env.DISCORD_CHANGELOG_WEBHOOK_URL, {
                    version,
                    title,
                    changes,
                });
            }

            return {
                version,
                title,
                publishedAt: published.toISOString(),
                changes,
            };
        });

        return c.json(result, 201);
    },
);

export default changelogsRoute;
