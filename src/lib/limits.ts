import type { Context, MiddlewareHandler } from "hono";
import type { Bindings } from "../env";
import { RateLimitedError } from "./errors";

type Env = { Bindings: Bindings };
const buckets = new Map<string, number[]>();
const capacity = 10000;

// One sliding window per policy and identity. Keep memory bounded even
// during high cardinality bursts without scanning all keys on each hit.
export function enforce(
    policy: string,
    identity: string,
    max: number,
    windowMs = 60000,
) {
    const key = `${policy}:${identity}`;
    const now = Date.now();
    const recent = (buckets.get(key) ?? []).filter((t) => t > now - windowMs);
    if (recent.length >= max)
        throw new RateLimitedError(
            "Too many requests",
            Math.max(
                1,
                Math.ceil(((recent[0] ?? now) + windowMs - now) / 1000),
            ),
        );
    buckets.delete(key);
    if (buckets.size >= capacity) {
        const oldest = buckets.keys().next().value;
        if (oldest !== undefined) buckets.delete(oldest);
    }
    recent.push(now);
    buckets.set(key, recent);
}

export function userLimit(policy: string, max: number): MiddlewareHandler<Env> {
    return async (c, next) => {
        enforce(policy, c.get("userId"), max);
        await next();
    };
}

const busy = new WeakSet<object>();
export function pressure(c: Context<Env>) {
    return busy.has(c);
}

function policy(path: string): [string, number] {
    if (path.startsWith("/v1/admin/")) return ["admin", 60];
    if (path.startsWith("/v1/bot/")) return ["bot", 150];
    if (path.startsWith("/v1/auth/")) return ["auth", 10];
    if (path.startsWith("/v1/analytics/")) return ["analytics", 30];
    if (path.startsWith("/v1/users/") || path.startsWith("/v1/watch-time/"))
        return ["account", 120];
    if (path === "/v1/leaderboard") return ["leaderboard", 30];
    if (path === "/v1/health") return ["health", 60];
    return ["public", 60];
}

export const traffic: MiddlewareHandler<Env> = async (c, next) => {
    if (c.req.method === "OPTIONS") return next();
    const ip = c.req.header("CF-Connecting-IP") ?? "unknown";
    const [scope, max] = policy(c.req.path);
    enforce(scope, ip, max);
    // Native counters are shared across isolates at one Cloudflare location.
    // Keep local controls available if a binding is missing or unavailable.
    const [burst, load] = await Promise.all([
        c.env.IP_BURST?.limit({ key: ip }).catch(() => undefined),
        c.env.TRAFFIC_PRESSURE?.limit({ key: "traffic" }).catch(
            () => undefined,
        ),
    ]);
    if (load && !load.success) busy.add(c);
    if (burst && !burst.success)
        throw new RateLimitedError("Too many requests", 60);
    await next();
};
