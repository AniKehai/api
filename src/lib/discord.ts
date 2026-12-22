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
    if (!guildId || !botToken) return null;
    try {
        const res = await fetch(
            `https://discord.com/api/v10/guilds/${guildId}/members/${userId}`,
            {
                headers: { Authorization: `Bot ${botToken}` },
                signal: AbortSignal.timeout(5000),
            },
        );
        if (res.status === 200) return true;
        if (res.status === 404) {
            const body = (await res.json()) as { code?: number };
            // Only Unknown Member is a definitive negative.
            if (body.code === 10007) return false;
        }
    } catch {
        // Leave the lookup pending for the bot.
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

export async function sendChangelogWebhook(
    webhookUrl: string | undefined,
    changelog: ChangelogPayload,
): Promise<"sent" | "unconfigured" | "failed"> {
    if (!webhookUrl) {
        console.error("[changelog] Missing DISCORD_CHANGELOG_WEBHOOK_URL");
        return "unconfigured";
    }
    try {
        const url = new URL(webhookUrl);
        url.searchParams.set("wait", "true");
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
        const response = await fetch(url, {
            method: "POST",
            redirect: "error",
            signal: AbortSignal.timeout(5000),
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
                embeds: [embed],
                allowed_mentions: { parse: [] },
            }),
        });
        await response.body?.cancel();
        if (response.ok) return "sent";
        console.error("[changelog] Discord rejected webhook", response.status);
    } catch {
        // Never log the webhook URL or token.
        console.error("[changelog] Discord delivery could not be confirmed");
    }
    return "failed";
}
