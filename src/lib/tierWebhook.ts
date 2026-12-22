import { and, eq, or } from "drizzle-orm";
import { schema, withDb } from "../db";
import type { Bindings } from "../env";

// Keep positive thresholds aligned with discord-bot/src/config/tiers.ts.
const days = [1, 2, 3, 5, 8, 12, 20, 35, 55, 80, 110, 150, 200, 250, 300];
// Return the next threshold with existing responses so clients need no tier polling.
export function tierProgress(totalSeconds: number) {
    const next = days.find((day) => day * 86400 > totalSeconds);
    return { totalSeconds, nextTierSeconds: next ? next * 86400 : null };
}

export function crossedTier(total: number, delta: number) {
    return days.some(
        (day) => total - delta < day * 86400 && total >= day * 86400,
    );
}

// A delayed acknowledgement must never clear a newer promotion.
export function acknowledgeTiers(
    env: Bindings,
    delivered: { discordId: string; seconds: number }[],
) {
    if (!delivered.length) return;
    return withDb(env, (db) =>
        db
            .update(schema.users)
            .set({ pendingTierSeconds: null })
            .where(
                or(
                    ...delivered.map(({ discordId, seconds }) =>
                        and(
                            eq(schema.users.discordId, discordId),
                            eq(schema.users.pendingTierSeconds, seconds),
                        ),
                    ),
                ),
            ),
    );
}

export function tierWebhookConfigured(env: Bindings) {
    return Boolean(
        env.TIER_WEBHOOK_URL?.startsWith("https://") &&
            (env.TIER_WEBHOOK_SECRET?.trim().length ?? 0) >= 32 &&
            env.DISCORD_GUILD_ID,
    );
}

export async function notifyTier(
    env: Bindings,
    discordId: string,
    seconds: number,
) {
    const url = env.TIER_WEBHOOK_URL;
    const secret = env.TIER_WEBHOOK_SECRET?.trim();
    if (!url || !secret || !tierWebhookConfigured(env)) {
        console.error("[tiers] Invalid webhook configuration");
        return;
    }
    const body = JSON.stringify({
        discordId,
        seconds,
        guild: env.DISCORD_GUILD_ID,
        at: Date.now(),
    });
    const encoder = new TextEncoder();
    const key = await crypto.subtle.importKey(
        "raw",
        encoder.encode(secret),
        { name: "HMAC", hash: "SHA-256" },
        false,
        ["sign"],
    );
    const mac = await crypto.subtle.sign("HMAC", key, encoder.encode(body));
    const signature = Array.from(new Uint8Array(mac), (b) =>
        b.toString(16).padStart(2, "0"),
    ).join("");
    for (let attempt = 0; attempt < 3; attempt++) {
        if (attempt)
            await new Promise((resolve) => setTimeout(resolve, attempt * 1000));
        try {
            const response = await fetch(url, {
                method: "POST",
                body,
                // Do not forward signed events to a redirect destination.
                redirect: "manual",
                signal: AbortSignal.timeout(5000),
                headers: {
                    "content-type": "application/json",
                    "x-tier-signature": signature,
                },
            });
            if (response.status === 204) return true;
            console.error("[tiers] Webhook HTTP status", response.status);
            await response.body?.cancel();
            if (
                response.status < 500 &&
                response.status !== 429 &&
                response.status !== 408
            )
                break;
        } catch {
            // A timeout may mean the first delivery is still being processed.
        }
    }
    console.error(
        "[tiers] Delivery failed. Promotion queued for bot recovery.",
    );
}
