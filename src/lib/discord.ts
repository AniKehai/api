import { z } from "zod";
import type { Bindings } from "../env";

export interface DiscordUser {
    id: string;
    username: string;
    global_name: string | null;
    avatar: string | null;
}

export async function fetchDiscordUser(
    accessToken: string,
): Promise<DiscordUser> {
    const res = await fetch("https://discord.com/api/v10/users/@me", {
        headers: { Authorization: `Bearer ${accessToken}` },
    });
    if (!res.ok) {
        if (res.status === 401) {
            throw new Error("Invalid Discord access token");
        }
        throw new Error(`Discord API error: ${res.status}`);
    }
    return (await res.json()) as DiscordUser;
}

export async function checkGuildMembership(
    guildId: string,
    userId: string,
    botToken: string,
): Promise<boolean | null> {
    const token = botToken?.trim();
    if (!guildId || !token) {
        console.error("[membership] Missing Worker guild ID or bot token");
        return null;
    }
    try {
        const res = await fetch(
            `https://discord.com/api/v10/guilds/${guildId}/members/${userId}`,
            {
                headers: { Authorization: `Bot ${token}` },
                signal: AbortSignal.timeout(5000),
            },
        );
        if (res.status === 200) return true;
        if (res.status === 404) {
            const body = (await res.json()) as { code?: number };
            // Only Unknown Member is a definitive negative.
            if (body.code === 10007) return false;
        }
        console.warn("[membership] Discord lookup returned HTTP", res.status);
    } catch {
        console.warn("[membership] Discord lookup timed out or failed");
    }
    return null;
}

export function buildDiscordAvatarUrl(
    discordId: string,
    avatarHash: string | null,
): string {
    if (avatarHash) {
        const ext = avatarHash.startsWith("a_") ? "gif" : "png";
        return `https://cdn.discordapp.com/avatars/${discordId}/${avatarHash}.${ext}?size=256`;
    }
    const discriminator = Number(discordId) % 5;
    return `https://cdn.discordapp.com/embed/avatars/${discriminator}.png`;
}

export interface ChangelogPayload {
    version: string;
    title: string;
    changes: { added: string[]; fixed: string[]; improved: string[] };
}

// Keep each Discord embed field within 1,024 UTF-16 units. Full notes stay on the site.
function changeList(items: string[]) {
    const text = items.join("\n") || "—";
    return text.length <= 1024
        ? text
        : `${text
              .slice(0, 1023)
              .trimEnd()
              .replace(/[\uD800-\uDBFF]$/, "")}…`;
}

const discordId = /^\d{16,20}$/;

type Delivery =
    | {
          discord: "sent";
          discordMessage: { guildId: string; channelId: string; id: string };
      }
    | { discord: "failed" | "unconfigured"; discordError: string };

function deliveryError(reason: string, unconfigured = false): Delivery {
    console.error("[changelog]", reason);
    return {
        discord: unconfigured ? "unconfigured" : "failed",
        discordError: reason,
    };
}

async function verifiedWebhook(env: Bindings, signal: AbortSignal) {
    const raw = env.DISCORD_CHANGELOG_WEBHOOK_URL;
    if (!raw) return;
    const url = new URL(raw);
    if (
        url.origin !== "https://discord.com" ||
        !/^\/api\/(?:v\d+\/)?webhooks\/\d+\/[\w-]+\/?$/.test(url.pathname)
    )
        return;
    // A thread_id query can redirect the message away from the configured channel.
    url.search = "";
    const response = await fetch(url, { redirect: "manual", signal });
    if (!response.ok) return;
    const hook = z
        .object({ guild_id: z.string(), channel_id: z.string() })
        .parse(await response.json());
    if (
        hook.guild_id !== env.DISCORD_GUILD_ID ||
        hook.channel_id !== env.DISCORD_CHANGELOG_CHANNEL_ID
    ) {
        console.error(
            "[changelog] Fallback webhook targets another guild or channel",
        );
        return;
    }
    url.searchParams.set("wait", "true");
    return url;
}

export async function sendChangelog(
    env: Bindings,
    changelog: ChangelogPayload,
): Promise<Delivery> {
    const {
        DISCORD_GUILD_ID: guildId,
        DISCORD_CHANGELOG_CHANNEL_ID: channelId,
        DISCORD_BOT_TOKEN: token,
    } = env;
    if (!discordId.test(guildId) || !discordId.test(channelId))
        return deliveryError(
            "Check DISCORD_GUILD_ID and DISCORD_CHANGELOG_CHANNEL_ID on the Worker.",
            true,
        );
    try {
        const embed = {
            title: `${changelog.version} — ${changelog.title}`,
            url: "https://anikehai.app/changelog",
            color: 0x5865f2,
            fields: [
                {
                    name: "✨ Added",
                    value: changeList(changelog.changes.added),
                },
                {
                    name: "🐛 Fixed",
                    value: changeList(changelog.changes.fixed),
                },
                {
                    name: "🔧 Improved",
                    value: changeList(changelog.changes.improved),
                },
            ],
            timestamp: new Date().toISOString(),
        };
        const signal = AbortSignal.timeout(7000);
        // Workers support manual redirects without a compatibility flag.
        // Let the status check reject 3xx without forwarding credentials.
        const options = {
            method: "POST",
            redirect: "manual",
            signal,
            body: JSON.stringify({
                embeds: [embed],
                allowed_mentions: { parse: [] },
            }),
        } as const;
        const headers = { "Content-Type": "application/json" };
        let response = token
            ? await fetch(
                  `https://discord.com/api/v10/channels/${channelId}/messages`,
                  {
                      ...options,
                      headers: { ...headers, Authorization: `Bot ${token}` },
                  },
              )
            : undefined;

        // Never retry ambiguous failures. Discord may already have saved the post.
        if (!response || [401, 403, 404].includes(response.status)) {
            const webhook = await verifiedWebhook(env, signal);
            if (webhook)
                response = await fetch(webhook, { ...options, headers });
        }
        if (!response)
            return deliveryError(
                "Check the Worker bot token and changelog webhook destination.",
                true,
            );
        if (!response.ok) {
            const hint =
                response.status === 403
                    ? "Check View Channel, Send Messages and Embed Links."
                    : response.status === 401
                      ? "Check the Worker bot token or webhook."
                      : response.status === 404
                        ? "Check the channel ID and bot access."
                        : response.status === 429
                          ? "Wait before trying again."
                          : "Check the channel before retrying.";
            return deliveryError(
                `Discord returned HTTP ${response.status}. ${hint}`,
            );
        }
        const message = z
            .object({
                id: z.string().regex(discordId),
                channel_id: z.string(),
                guild_id: z.string().optional(),
            })
            .parse(await response.json());
        if (
            message.channel_id !== channelId ||
            (message.guild_id && message.guild_id !== guildId)
        )
            return deliveryError(
                "Discord did not confirm a message in the configured channel. Check before retrying.",
            );
        return {
            discord: "sent",
            discordMessage: { guildId, channelId, id: message.id },
        };
    } catch {
        return deliveryError(
            "Discord delivery unconfirmed. Check the channel before retrying.",
        );
    }
}
