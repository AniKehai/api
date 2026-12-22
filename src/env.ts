type LimitBinding = {
    limit(options: { key: string }): Promise<{ success: boolean }>;
};
export interface Bindings {
    IP_BURST?: LimitBinding;
    TRAFFIC_PRESSURE?: LimitBinding;
    TIER_WEBHOOK_URL?: string;
    TIER_WEBHOOK_SECRET?: string;
    QUOTA_MODE?: "normal" | "conserve";
    REQUEST_METRICS?: string;
    HYPERDRIVE: {
        connectionString: string;
    };
    DATABASE_URL: string;
    ALLOWED_ORIGINS: string;
    DISCORD_GUILD_ID: string;
    DISCORD_INVITE_URL: string;
    LEADERBOARD_DEFAULT_LIMIT: string;
    LEADERBOARD_MAX_LIMIT: string;
    JWT_SECRET: string;
    DISCORD_BOT_TOKEN: string;
    BOT_API_KEY: string;
    ADMIN_API_TOKEN?: string;
    ADMIN_API_KEY: string;
    DISCORD_CHANGELOG_CHANNEL_ID: string;
    DISCORD_CHANGELOG_WEBHOOK_URL?: string;
}

export function getAllowedOrigins(allowedOrigins: string): string[] {
    return allowedOrigins
        .split(",")
        .map((o) => o.trim())
        .filter(Boolean);
}
