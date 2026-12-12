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

export async function sendChangelogWebhook(
    webhookUrl: string,
    changelog: ChangelogPayload,
): Promise<void> {
    try {
        const embed = {
            title: `${changelog.version} — ${changelog.title}`,
            color: 0x5865f2,
            fields: [
                {
                    name: "✨ Added",
                    value: changelog.changes.added.length
                        ? changelog.changes.added.join("\n")
                        : "—",
                    inline: false,
                },
                {
                    name: "🐛 Fixed",
                    value: changelog.changes.fixed.length
                        ? changelog.changes.fixed.join("\n")
                        : "—",
                    inline: false,
                },
                {
                    name: "🔧 Improved",
                    value: changelog.changes.improved.length
                        ? changelog.changes.improved.join("\n")
                        : "—",
                    inline: false,
                },
            ],
            timestamp: new Date().toISOString(),
        };
        await fetch(webhookUrl, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ embeds: [embed] }),
        });
    } catch (err) {
        console.error("Failed to send changelog webhook:", err);
    }
}
