import { z } from "zod";

export interface Bindings {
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
    ADMIN_API_KEY: string;
    DISCORD_CHANGELOG_WEBHOOK_URL: string;
}

const envSchema = z.object({
    ALLOWED_ORIGINS: z.string().min(1),
    DISCORD_GUILD_ID: z.string().min(1),
    DISCORD_INVITE_URL: z.string().url(),
    LEADERBOARD_DEFAULT_LIMIT: z.string().regex(/^\d+$/).transform(Number),
    LEADERBOARD_MAX_LIMIT: z.string().regex(/^\d+$/).transform(Number),
    JWT_SECRET: z.string().min(32),
    DISCORD_BOT_TOKEN: z.string().min(1),
    BOT_API_KEY: z.string().min(1),
    ADMIN_API_KEY: z.string().min(1),
    DISCORD_CHANGELOG_WEBHOOK_URL: z.string().url(),
});

type EnvVars = z.infer<typeof envSchema>;

export function parseEnv(env: Partial<Bindings>): EnvVars {
    return envSchema.parse(env);
}

export function getAllowedOrigins(allowedOrigins: string): string[] {
    return allowedOrigins
        .split(",")
        .map((o) => o.trim())
        .filter(Boolean);
}
