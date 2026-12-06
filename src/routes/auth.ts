import { zValidator } from "@hono/zod-validator";
import { eq } from "drizzle-orm";
import { Hono } from "hono";
import { z } from "zod";
import { type Db, schema, withDb } from "../db";
import type { Bindings } from "../env";
import { signJwt } from "../lib/auth";
import {
    buildDiscordAvatarUrl,
    checkGuildMembership,
    type DiscordUser,
    fetchDiscordUser,
} from "../lib/discord";
import { UnauthorizedError } from "../lib/errors";

const authRoute = new Hono<{ Bindings: Bindings }>();

const discordAuthSchema = z.object({
    accessToken: z.string().min(1),
});

authRoute.post("/discord", zValidator("json", discordAuthSchema), async (c) => {
    const { accessToken } = c.req.valid("json");
    const env = c.env;

    let discordUser: DiscordUser;
    try {
        discordUser = await fetchDiscordUser(accessToken);
    } catch {
        throw new UnauthorizedError("Invalid Discord access token");
    }

    let isGuildMember: boolean | null = null;
    if (env.DISCORD_GUILD_ID) {
        isGuildMember = await checkGuildMembership(
            env.DISCORD_GUILD_ID,
            discordUser.id,
            env.DISCORD_BOT_TOKEN,
        );
    }

    const avatarUrl = buildDiscordAvatarUrl(discordUser.id, discordUser.avatar);

    const result = await withDb(env, async (db: Db) => {
        const existing = await db
            .select()
            .from(schema.users)
            .where(eq(schema.users.discordId, discordUser.id))
            .limit(1);

        const existingUser = existing.at(0);
        const effectiveOptIn = existingUser
            ? existingUser.leaderboardOptIn
            : true;
        const effectiveGuildMember =
            isGuildMember ?? existingUser?.isGuildMember ?? false;

        if (existingUser) {
            await db
                .update(schema.users)
                .set({
                    username: discordUser.username,
                    globalName: discordUser.global_name,
                    avatarHash: discordUser.avatar,
                    isGuildMember: effectiveGuildMember,
                    guildCheckedAt:
                        isGuildMember !== null
                            ? new Date()
                            : existingUser.guildCheckedAt,
                    updatedAt: new Date(),
                })
                .where(eq(schema.users.discordId, discordUser.id));
        } else {
            await db.insert(schema.users).values({
                discordId: discordUser.id,
                username: discordUser.username,
                globalName: discordUser.global_name,
                avatarHash: discordUser.avatar,
                isGuildMember: effectiveGuildMember,
                guildCheckedAt: isGuildMember !== null ? new Date() : null,
            });
        }

        const token = await signJwt(env, discordUser.id);
        return {
            token,
            user: {
                discordId: discordUser.id,
                username: discordUser.username,
                globalName: discordUser.global_name,
                avatarUrl,
                leaderboardOptIn: effectiveOptIn,
                isGuildMember: effectiveGuildMember,
            },
        };
    });

    return c.json(result);
});

export default authRoute;
