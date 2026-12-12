import { zValidator } from "@hono/zod-validator";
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
        const profile = {
            username: discordUser.username,
            globalName: discordUser.global_name,
            avatarHash: discordUser.avatar,
        };
        // Unknown membership keeps the last known flag on conflict. A null
        // check time lets the bot verify it without waiting for another join.
        const membership =
            isGuildMember === null
                ? { guildCheckedAt: null }
                : { isGuildMember, guildCheckedAt: new Date() };
        const [saved] = await db
            .insert(schema.users)
            .values({ discordId: discordUser.id, ...profile, ...membership })
            .onConflictDoUpdate({
                target: schema.users.discordId,
                set: { ...profile, ...membership, updatedAt: new Date() },
            })
            .returning({
                isGuildMember: schema.users.isGuildMember,
                leaderboardOptIn: schema.users.leaderboardOptIn,
            });
        if (!saved) throw new Error("Could not save Discord profile");

        const token = await signJwt(env, discordUser.id);
        return {
            token,
            user: {
                discordId: discordUser.id,
                username: discordUser.username,
                globalName: discordUser.global_name,
                avatarUrl,
                leaderboardOptIn: saved.leaderboardOptIn,
                isGuildMember: saved.isGuildMember,
            },
        };
    });

    return c.json(result);
});

export default authRoute;
