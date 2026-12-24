import { zValidator } from "@hono/zod-validator";
import { sql } from "drizzle-orm";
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

    const lookupStarted = new Date();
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
                : { isGuildMember, guildCheckedAt: lookupStarted };
        // A token refresh can overlap a bot event. Never replace a more
        // recent decision, or erase a fresh confirmation on a failed lookup.
        const checked = schema.users.guildCheckedAt;
        const newer = sql`${checked} >= ${lookupStarted.toISOString()}::timestamptz`;
        const onConflictMembership =
            isGuildMember === null
                ? {
                      guildCheckedAt: sql`case when ${checked} >= now() - interval '15 minutes' then ${checked} else null end`,
                  }
                : {
                      isGuildMember: sql`case when ${newer} then ${schema.users.isGuildMember} else excluded.is_guild_member end`,
                      guildCheckedAt: sql`case when ${newer} then ${checked} else excluded.guild_checked_at end`,
                  };
        const [saved] = await db
            .insert(schema.users)
            .values({
                discordId: discordUser.id,
                ...profile,
                ...membership,
                leaderboardOptIn: false,
            })
            .onConflictDoUpdate({
                target: schema.users.discordId,
                set: {
                    ...profile,
                    ...onConflictMembership,
                    updatedAt: new Date(),
                },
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
