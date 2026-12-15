import { Hono } from "hono";
import { cors } from "hono/cors";
import { HTTPException } from "hono/http-exception";
import type { Bindings } from "./env";
import { getAllowedOrigins } from "./env";
import { ApiError } from "./lib/errors";
import { pressure, traffic } from "./lib/limits";
import admin from "./routes/admin";
import analyticsRoute, { getPublicStatsHandler } from "./routes/analytics";
import authRoute from "./routes/auth";
import botRoute from "./routes/bot";
import changelogsRoute from "./routes/changelogs";
import contentRoute from "./routes/content";
import leaderboardRoute from "./routes/leaderboard";
import usersRoute from "./routes/users";
import watchTimeRoute from "./routes/watchTime";

const app = new Hono<{ Bindings: Bindings }>();

// No separate metering requests or database writes. Only log route templates.
app.use("*", async (c, next) => {
    await next();
    if (c.env.QUOTA_MODE === "conserve" || pressure(c))
        c.header("X-AniKehai-Quota", "conserve");
    if (c.env.REQUEST_METRICS === "true")
        console.log(
            JSON.stringify({
                event: "api_request",
                day: new Date().toISOString().slice(0, 10),
                route: c.req.routePath,
                method: c.req.method,
                status: c.res.status,
            }),
        );
});

app.use("/v1/admin/*", traffic);
app.route("/v1/admin", admin);

app.use(
    "*",
    cors({
        origin: (origin, c) => {
            const allowed = getAllowedOrigins(c.env.ALLOWED_ORIGINS);
            const extensionOrigins = [
                "chrome-extension://",
                "moz-extension://",
            ];
            if (allowed.includes(origin)) return origin;
            if (extensionOrigins.some((ext) => origin.startsWith(ext)))
                return origin;
            return null;
        },
        allowHeaders: [
            "Content-Type",
            "Authorization",
            "X-Bot-Api-Key",
            "X-Admin-Api-Key",
        ],
        allowMethods: ["GET", "POST", "PATCH", "OPTIONS"],
        exposeHeaders: ["Retry-After", "X-AniKehai-Quota"],
        maxAge: 86400,
        credentials: true,
    }),
);

app.use("*", traffic);
app.onError((err, c) => {
    if (err instanceof ApiError) {
        return err.toResponse();
    }
    if (err instanceof HTTPException) {
        return c.json(
            { error: { code: "HTTP_ERROR", message: err.message } },
            err.status,
        );
    }
    console.error("Unhandled error:", err);
    return c.json(
        { error: { code: "INTERNAL_ERROR", message: "Internal server error" } },
        500,
    );
});

app.get("/v1/health", (c) => {
    return c.json({ status: "ok", timestamp: new Date().toISOString() });
});

app.route("/v1/auth", authRoute);
app.route("/v1/users", usersRoute);
app.route("/v1/watch-time", watchTimeRoute);
app.route("/v1/leaderboard", leaderboardRoute);
app.route("/v1/analytics", analyticsRoute);
app.get("/v1/stats", getPublicStatsHandler);
app.route("/v1/changelogs", changelogsRoute);
app.route("/v1/bot", botRoute);
app.route("/v1", contentRoute);

export default app;
