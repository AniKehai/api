import { SignJWT } from "jose";

const API_URL = (process.env.API_URL ?? "http://localhost:8787").replace(
    /\/$/,
    "",
);
const JWT_SECRET = process.env.JWT_SECRET;
const BOT_API_KEY = process.env.BOT_API_KEY;
const ADMIN_API_KEY = process.env.ADMIN_API_KEY;

if (!JWT_SECRET || !BOT_API_KEY || !ADMIN_API_KEY) {
    console.error(
        "Missing JWT_SECRET, BOT_API_KEY, or ADMIN_API_KEY. Run with: bun --env-file=.dev.vars run scripts/test-endpoints.ts",
    );
    process.exit(1);
}

export const TEST_USER_ID = "999999999999999999";
export const TEST_INSTALL_ID = "11111111-1111-4111-8111-111111111111";
export const TEST_CHANGELOG_VERSION = "0.0.0-e2e-test";

let passed = 0;
let failed = 0;

function assert(condition: boolean, message: string): asserts condition {
    if (!condition) {
        throw new Error(message);
    }
}

async function runStep(name: string, fn: () => Promise<void>): Promise<void> {
    try {
        await fn();
        passed += 1;
        console.log(`PASS  ${name}`);
    } catch (error) {
        failed += 1;
        const message = error instanceof Error ? error.message : String(error);
        console.error(`FAIL  ${name} -> ${message}`);
    }
}

const token = await new SignJWT({ sub: TEST_USER_ID })
    .setProtectedHeader({ alg: "HS256" })
    .setIssuedAt()
    .setExpirationTime("1h")
    .sign(new TextEncoder().encode(JWT_SECRET));

console.log(`Testing AniKehai API at ${API_URL}\n`);

// 1. Health
await runStep("GET /v1/health -> 200", async () => {
    const res = await fetch(`${API_URL}/v1/health`);
    const body = (await res.json()) as { status?: string };
    assert(res.status === 200, `Expected 200, got ${res.status}`);
    assert(body.status === "ok", `Unexpected body: ${JSON.stringify(body)}`);
});

// 2. Analytics Ping & Public Stats
await runStep("POST /v1/analytics/ping -> 204", async () => {
    const res = await fetch(`${API_URL}/v1/analytics/ping`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
            installId: TEST_INSTALL_ID,
            browser: "chrome",
            extensionVersion: "3.0.0",
            os: "linux",
            site: "hianime",
        }),
    });
    assert(res.status === 204, `Expected 204, got ${res.status}`);
});

await runStep("GET /v1/stats -> reports installs and activity", async () => {
    const res = await fetch(`${API_URL}/v1/stats`);
    const body = (await res.json()) as {
        totalInstalls?: number;
        dailyActiveUsers?: number;
        weeklyActiveUsers?: number;
    };
    assert(res.status === 200, `Expected 200, got ${res.status}`);
    for (const key of [
        "totalInstalls",
        "dailyActiveUsers",
        "weeklyActiveUsers",
    ] as const) {
        assert(
            Number.isSafeInteger(body[key]) && (body[key] ?? 0) >= 1,
            `Invalid ${key}: ${JSON.stringify(body)}`,
        );
    }
});

// 3. Changelogs (Admin Auth, Create, List, ETag 304)
await runStep("POST /v1/changelogs without admin key -> 403", async () => {
    const res = await fetch(`${API_URL}/v1/changelogs`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
            version: TEST_CHANGELOG_VERSION,
            title: "Unauthorized Test",
            notifyDiscord: false,
            changes: { added: [], fixed: [], improved: [] },
        }),
    });
    assert(res.status === 403, `Expected 403, got ${res.status}`);
});

await runStep("POST /v1/changelogs with admin key -> 201", async () => {
    const res = await fetch(`${API_URL}/v1/changelogs`, {
        method: "POST",
        headers: {
            "Content-Type": "application/json",
            "X-Admin-Api-Key": ADMIN_API_KEY,
        },
        body: JSON.stringify({
            version: TEST_CHANGELOG_VERSION,
            title: "E2E Verification Release",
            notifyDiscord: false,
            changes: {
                added: ["Automated endpoint check"],
                fixed: [],
                improved: [],
            },
        }),
    });
    assert(res.status === 201, `Expected 201, got ${res.status}`);
});

await runStep("GET /v1/changelogs & ETag 304", async () => {
    const res = await fetch(`${API_URL}/v1/changelogs?limit=5`);
    assert(res.status === 200, `Expected 200, got ${res.status}`);
    const etag = res.headers.get("ETag");
    assert(typeof etag === "string" && etag.length > 0, "Missing ETag header");

    const cachedRes = await fetch(`${API_URL}/v1/changelogs?limit=5`, {
        headers: { "If-None-Match": etag },
    });
    assert(
        cachedRes.status === 304,
        `Expected 304 on ETag match, got ${cachedRes.status}`,
    );
});

// 4. Exclusive Discord Bot Endpoints
await runStep(
    "GET /v1/bot/users/:id/stats without bot key -> 403",
    async () => {
        const res = await fetch(
            `${API_URL}/v1/bot/users/${TEST_USER_ID}/stats`,
        );
        assert(res.status === 403, `Expected 403, got ${res.status}`);
    },
);

await runStep("POST /v1/bot/members/sync -> 200", async () => {
    const res = await fetch(`${API_URL}/v1/bot/members/sync`, {
        method: "POST",
        headers: {
            "Content-Type": "application/json",
            "X-Bot-Api-Key": BOT_API_KEY,
        },
        body: JSON.stringify({
            discordId: TEST_USER_ID,
            isGuildMember: true,
            username: "e2e_test_watcher",
        }),
    });
    const body = (await res.json()) as { success?: boolean };
    assert(res.status === 200 && body.success === true, "Member sync failed");
});

await runStep("GET /v1/bot/users/:id/stats -> 200", async () => {
    const res = await fetch(`${API_URL}/v1/bot/users/${TEST_USER_ID}/stats`, {
        headers: { "X-Bot-Api-Key": BOT_API_KEY },
    });
    const body = (await res.json()) as {
        user?: { discordId?: string };
        isGuildMember?: boolean;
        leaderboardOptIn?: boolean;
    };
    assert(res.status === 200, `Expected 200, got ${res.status}`);
    assert(
        body.leaderboardOptIn === false,
        "Member sync must not opt the test user in",
    );
    assert(
        body.user?.discordId === TEST_USER_ID && body.isGuildMember === true,
        `Unexpected bot stats payload: ${JSON.stringify(body)}`,
    );
});

await runStep(
    "POST /v1/bot/members/reconcile rejects an empty list",
    async () => {
        const res = await fetch(`${API_URL}/v1/bot/members/reconcile`, {
            method: "POST",
            headers: {
                "Content-Type": "application/json",
                "X-Bot-Api-Key": BOT_API_KEY,
            },
            body: JSON.stringify({ memberIds: [] }),
        });
        assert(
            res.status === 400,
            "Expected an empty membership list to be rejected",
        );
    },
);

// 5. Auth Endpoint Invalid Token Check
await runStep("POST /v1/auth/discord with invalid token -> 401", async () => {
    const res = await fetch(`${API_URL}/v1/auth/discord`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ accessToken: "invalid_test_oauth_token" }),
    });
    assert(res.status === 401, `Expected 401, got ${res.status}`);
});

// 6. Watch-Time Sync, Wall-Clock Cap, User Stats & Leaderboard
async function setParticipation(leaderboardOptIn: boolean) {
    const patchRes = await fetch(`${API_URL}/v1/users/me/preferences`, {
        method: "PATCH",
        headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ leaderboardOptIn }),
    });
    assert(patchRes.status === 200, `Expected 200, got ${patchRes.status}`);
}
await runStep("PATCH /v1/users/me/preferences opts in before sync", () =>
    setParticipation(true),
);
await runStep("POST /v1/watch-time/sync -> credits 120s", async () => {
    const res = await fetch(`${API_URL}/v1/watch-time/sync`, {
        method: "POST",
        headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ deltaSeconds: 120, site: "hianime" }),
    });
    const body = (await res.json()) as {
        accepted?: boolean;
        addedSeconds?: number;
    };
    assert(res.status === 200, `Expected 200, got ${res.status}`);
    assert(
        body.accepted === true && body.addedSeconds === 120,
        `Expected 120s credited, got ${JSON.stringify(body)}`,
    );
});

await runStep(
    "POST /v1/watch-time/sync immediate repeat -> wall-clock capped",
    async () => {
        const res = await fetch(`${API_URL}/v1/watch-time/sync`, {
            method: "POST",
            headers: {
                "Content-Type": "application/json",
                Authorization: `Bearer ${token}`,
            },
            body: JSON.stringify({ deltaSeconds: 120, site: "hianime" }),
        });
        const body = (await res.json()) as {
            accepted?: boolean;
            addedSeconds?: number;
        };
        assert(res.status === 200, `Expected 200, got ${res.status}`);
        assert(
            body.accepted === true && (body.addedSeconds ?? 999) <= 15,
            `Expected wall-clock cap <= 15s (was 120s), got ${JSON.stringify(body)}`,
        );
    },
);

await runStep("GET /v1/users/me/stats -> 200 with guild stats", async () => {
    const res = await fetch(`${API_URL}/v1/users/me/stats`, {
        headers: { Authorization: `Bearer ${token}` },
    });
    const body = (await res.json()) as {
        isGuildMember?: boolean;
        leaderboardOptIn?: boolean;
        stats?: { weekly?: { watchSeconds?: number } };
    };
    assert(res.status === 200, `Expected 200, got ${res.status}`);
    assert(
        body.isGuildMember === true &&
            body.leaderboardOptIn === true &&
            (body.stats?.weekly?.watchSeconds ?? 0) >= 120,
        `Unexpected /me/stats payload: ${JSON.stringify(body)}`,
    );
});

await runStep(
    "GET /v1/leaderboard -> includes opted-in guild member",
    async () => {
        const res = await fetch(
            `${API_URL}/v1/leaderboard?period=weekly&limit=20`,
        );
        const body = (await res.json()) as {
            entries?: Array<{ discordId: string }>;
        };
        assert(res.status === 200, `Expected 200, got ${res.status}`);
        const found = (body.entries ?? []).some(
            (entry) => entry.discordId === TEST_USER_ID,
        );
        assert(found, "Test user missing from public weekly leaderboard");
    },
);

// 7. Opt-Out Preferences & Hidden From Leaderboard
await runStep(
    "PATCH /v1/users/me/preferences (opt-out) & hide from leaderboard",
    async () => {
        await setParticipation(false);

        const syncRes = await fetch(`${API_URL}/v1/watch-time/sync`, {
            method: "POST",
            headers: {
                "Content-Type": "application/json",
                Authorization: `Bearer ${token}`,
            },
            body: JSON.stringify({ deltaSeconds: 60, site: "hianime" }),
        });
        const syncBody = (await syncRes.json()) as {
            accepted?: boolean;
            reason?: string;
        };
        assert(
            syncBody.accepted === false && syncBody.reason === "opted_out",
            `Expected opted_out rejection, got ${JSON.stringify(syncBody)}`,
        );

        const lbRes = await fetch(
            `${API_URL}/v1/leaderboard?period=weekly&limit=20`,
        );
        const lbBody = (await lbRes.json()) as {
            entries?: Array<{ discordId: string }>;
        };
        const stillVisible = (lbBody.entries ?? []).some(
            (entry) => entry.discordId === TEST_USER_ID,
        );
        assert(
            !stillVisible,
            "Opted-out user should not appear on leaderboard",
        );
    },
);

// 8. New Endpoints (Phase 2)
await runStep(
    "GET /v1/sites returns the supported site directory",
    async () => {
        const res = await fetch(`${API_URL}/v1/sites`);
        const { sites } = (await res.json()) as {
            sites: Array<{
                key: string;
                displayName: string;
                domains: string[];
            }>;
        };
        assert(res.status === 200, `Expected 200, got ${res.status}`);
        assert(
            Array.isArray(sites) && sites.length > 0,
            "Expected supported sites",
        );
        assert(
            new Set(sites.map((site) => site.key)).size === sites.length,
            "Duplicate site keys",
        );
        for (const site of sites) {
            assert(
                site.key && site.displayName && site.domains?.length,
                "Invalid site entry",
            );
        }
    },
);

await runStep(
    "GET /v1/bot/members/watch-time without bot key -> 403",
    async () => {
        const res = await fetch(`${API_URL}/v1/bot/members/watch-time`);
        assert(res.status === 403, `Expected 403, got ${res.status}`);
    },
);

await runStep(
    "GET /v1/bot/members/watch-time excludes opted-out users",
    async () => {
        const res = await fetch(`${API_URL}/v1/bot/members/watch-time`, {
            headers: { "X-Bot-Api-Key": BOT_API_KEY },
        });
        const body = (await res.json()) as {
            members?: Array<{ discordId: string; allTimeWatchSeconds: number }>;
        };
        assert(res.status === 200, `Expected 200, got ${res.status}`);
        assert(
            Array.isArray(body.members),
            `Expected members array, got ${JSON.stringify(body)}`,
        );

        assert(
            !body.members.some((m) => m.discordId === TEST_USER_ID),
            "Opted-out test user is still visible to the tier sync",
        );
    },
);

console.log(`\nSummary: ${passed} passed, ${failed} failed`);
if (failed > 0) {
    process.exit(1);
}
