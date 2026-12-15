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
