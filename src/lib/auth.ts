import type { Context, Next } from "hono";
import { jwtVerify, SignJWT } from "jose";
import type { Bindings } from "../env";
import { ForbiddenError, UnauthorizedError } from "./errors";

const JWT_ALG = "HS256";
const JWT_EXPIRY = "7d";

async function getKey(env: Bindings): Promise<Uint8Array> {
    const encoder = new TextEncoder();
    return encoder.encode(env.JWT_SECRET);
}

export async function signJwt(
    env: Bindings,
    discordId: string,
): Promise<string> {
    const key = await getKey(env);
    return new SignJWT({ sub: discordId })
        .setProtectedHeader({ alg: JWT_ALG })
        .setIssuedAt()
        .setExpirationTime(JWT_EXPIRY)
        .sign(key);
}

export async function verifyJwt(env: Bindings, token: string): Promise<string> {
    const key = await getKey(env);
    const { payload } = await jwtVerify(token, key, { algorithms: [JWT_ALG] });
    const sub = payload.sub;
    if (typeof sub !== "string") {
        throw new UnauthorizedError("Invalid token subject");
    }
    return sub;
}

function timingSafeEqual(a: string, b: string): boolean {
    const encoder = new TextEncoder();
    const aBytes = encoder.encode(a);
    const bBytes = encoder.encode(b);
    if (aBytes.byteLength !== bBytes.byteLength) {
        return false;
    }
    const subtle = crypto.subtle as SubtleCrypto & {
        timingSafeEqual: (a: ArrayBufferView, b: ArrayBufferView) => boolean;
    };
    return subtle.timingSafeEqual(aBytes, bBytes);
}

export const requireUserJwt = async (
    c: Context<{ Bindings: Bindings }>,
    next: Next,
) => {
    const auth = c.req.header("Authorization");
    if (!auth?.startsWith("Bearer ")) {
        throw new UnauthorizedError("Missing Bearer token");
    }
    const token = auth.slice(7);
    try {
        const discordId = await verifyJwt(c.env, token);
        c.set("userId" as const, discordId);
        return next();
    } catch {
        throw new UnauthorizedError("Invalid or expired token");
    }
};

export const requireBotKey = async (
    c: Context<{ Bindings: Bindings }>,
    next: Next,
) => {
    const key = c.req.header("X-Bot-Api-Key");
    if (!key || !timingSafeEqual(key, c.env.BOT_API_KEY)) {
        throw new ForbiddenError("Invalid bot API key");
    }
    return next();
};

export const requireAdminKey = async (
    c: Context<{ Bindings: Bindings }>,
    next: Next,
) => {
    const key = c.req.header("X-Admin-Api-Key");
    if (!key || !timingSafeEqual(key, c.env.ADMIN_API_KEY)) {
        throw new ForbiddenError("Invalid admin API key");
    }
    return next();
};
