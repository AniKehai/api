import type { Bindings } from "../env";

// Keep positive thresholds aligned with discord-bot/src/config/tiers.ts.
const days = [1, 2, 3, 5, 8, 12, 20, 35, 55, 80, 110, 150, 200, 250, 300];
export function crossedTier(total: number, delta: number) {
    return days.some(
        (day) => total - delta < day * 86400 && total >= day * 86400,
    );
}

export async function notifyTier(
    env: Bindings,
    discordId: string,
    seconds: number,
) {
    const url = env.TIER_WEBHOOK_URL;
    const secret = env.TIER_WEBHOOK_SECRET;
    if (!url || !secret) return;
    if (!url.startsWith("https://") || secret.length < 32) {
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
                redirect: "error",
                signal: AbortSignal.timeout(5000),
                headers: {
                    "content-type": "application/json",
                    "x-tier-signature": signature,
                },
            });
            if (response.status === 204) return;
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
    console.error("[tiers] Delivery failed. Daily sync will reconcile roles.");
}
