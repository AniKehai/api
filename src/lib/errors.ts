export class ApiError extends Error {
    constructor(
        public readonly code: string,
        public readonly message: string,
        public readonly status: number = 400,
        public readonly details?: unknown,
    ) {
        super(message);
        this.name = "ApiError";
    }

    toResponse() {
        return Response.json(
            {
                error: {
                    code: this.code,
                    message: this.message,
                    details: this.details,
                },
            },
            { status: this.status },
        );
    }
}

export class UnauthorizedError extends ApiError {
    constructor(message = "Unauthorized", details?: unknown) {
        super("UNAUTHORIZED", message, 401, details);
    }
}

export class ForbiddenError extends ApiError {
    constructor(message = "Forbidden", details?: unknown) {
        super("FORBIDDEN", message, 403, details);
    }
}

export class NotFoundError extends ApiError {
    constructor(message = "Not found", details?: unknown) {
        super("NOT_FOUND", message, 404, details);
    }
}

export class RateLimitedError extends ApiError {
    constructor(
        message = "Rate limited",
        public readonly retryAfter?: number,
    ) {
        super("RATE_LIMITED", message, 429);
    }

    override toResponse() {
        const headers = new Headers();
        if (this.retryAfter) {
            headers.set("Retry-After", String(this.retryAfter));
        }
        return Response.json(
            { error: { code: this.code, message: this.message } },
            { status: this.status, headers },
        );
    }
}

export class BadRequestError extends ApiError {
    constructor(message = "Bad request", details?: unknown) {
        super("BAD_REQUEST", message, 400, details);
    }
}

export class InternalError extends ApiError {
    constructor(message = "Internal server error", details?: unknown) {
        super("INTERNAL_ERROR", message, 500, details);
    }
}

const rateLimitMap = new Map<string, number[]>();

export function checkRateLimit(
    key: string,
    maxRequests: number,
    windowMs: number,
): { allowed: boolean; retryAfter?: number } {
    const now = Date.now();
    const windowStart = now - windowMs;
    const requests = rateLimitMap.get(key) ?? [];
    const recentRequests = requests.filter((t) => t > windowStart);

    if (recentRequests.length >= maxRequests) {
        const oldest = recentRequests[0];
        if (oldest === undefined) {
            return { allowed: false, retryAfter: Math.ceil(windowMs / 1000) };
        }
        const retryAfter = Math.ceil((oldest + windowMs - now) / 1000);
        return { allowed: false, retryAfter: Math.max(1, retryAfter) };
    }

    recentRequests.push(now);
    rateLimitMap.set(key, recentRequests);

    if (rateLimitMap.size > 10000) {
        const entries = [...rateLimitMap.entries()];
        for (const [k, v] of entries) {
            const filtered = v.filter((t) => t > windowStart);
            if (filtered.length === 0) rateLimitMap.delete(k);
            else rateLimitMap.set(k, filtered);
        }
    }

    return { allowed: true };
}

import type { Context, Next } from "hono";

export function createRateLimiter(
    maxRequests: number,
    windowMs: number,
    keyFn: (c: Context) => string,
) {
    return async (c: Context, next: Next) => {
        const key = keyFn(c);
        const { allowed, retryAfter } = checkRateLimit(
            key,
            maxRequests,
            windowMs,
        );
        if (!allowed) {
            throw new RateLimitedError("Too many requests", retryAfter);
        }
        return next();
    };
}
