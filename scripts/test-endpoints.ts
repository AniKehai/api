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

await runStep("GET /v1/stats -> 200 with DAU/WAU >= 1", async () => {
    const res = await fetch(`${API_URL}/v1/stats`);
    const body = (await res.json()) as {
        dailyActiveUsers?: number;
        weeklyActiveUsers?: number;
    };
    assert(res.status === 200, `Expected 200, got ${res.status}`);
    assert(
        (body.dailyActiveUsers ?? 0) >= 1,
        `Expected dailyActiveUsers >= 1, got ${JSON.stringify(body)}`,
    );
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
    };
    assert(res.status === 200, `Expected 200, got ${res.status}`);
    assert(
        body.user?.discordId === TEST_USER_ID && body.isGuildMember === true,
        `Unexpected bot stats payload: ${JSON.stringify(body)}`,
    );
});

await runStep("POST /v1/bot/members/reconcile -> 200", async () => {
    const res = await fetch(`${API_URL}/v1/bot/members/reconcile`, {
        method: "POST",
        headers: {
            "Content-Type": "application/json",
            "X-Bot-Api-Key": BOT_API_KEY,
        },
        body: JSON.stringify({ memberIds: [TEST_USER_ID] }),
    });
    const body = (await res.json()) as { success?: boolean };
    assert(res.status === 200 && body.success === true, "Reconcile failed");
});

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
        stats?: { weekly?: { watchSeconds?: number } };
    };
    assert(res.status === 200, `Expected 200, got ${res.status}`);
    assert(
        body.isGuildMember === true &&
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
        const patchRes = await fetch(`${API_URL}/v1/users/me/preferences`, {
            method: "PATCH",
            headers: {
                "Content-Type": "application/json",
                Authorization: `Bearer ${token}`,
            },
            body: JSON.stringify({ leaderboardOptIn: false }),
        });
        assert(patchRes.status === 200, `Expected 200, got ${patchRes.status}`);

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
await runStep("GET /v1/sites -> 200 with 14 supported sites", async () => {
    const res = await fetch(`${API_URL}/v1/sites`);
    const body = (await res.json()) as {
        sites?: Array<{ key: string; displayName: string; domains: string[] }>;
    };
    assert(res.status === 200, `Expected 200, got ${res.status}`);
    assert(
        Array.isArray(body.sites) && body.sites.length === 14,
        `Expected 14 sites, got ${body.sites?.length ?? 0}`,
    );

    const expectedKeys = [
        "anigum",
        "anikoto",
        "animepahe",
        "animex",
        "aniwatch",
        "aniwave",
        "banime",
        "hianime",
        "kaa",
        "miruro-v2",
        "miruro",
        "myanimex",
        "reanime",
        "voiranime",
    ];
    const actualKeys = (body.sites ?? []).map((s) => s.key).sort();
    assert(
        JSON.stringify(actualKeys) === JSON.stringify(expectedKeys.sort()),
        `Site keys mismatch. Expected: ${expectedKeys.join(", ")}, Got: ${actualKeys.join(", ")}`,
    );
});

await runStep(
    "GET /v1/bot/members/watch-time without bot key -> 403",
    async () => {
        const res = await fetch(`${API_URL}/v1/bot/members/watch-time`);
        assert(res.status === 403, `Expected 403, got ${res.status}`);
    },
);

await runStep(
    "GET /v1/bot/members/watch-time with bot key -> 200 with test user",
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

        const testUser = body.members?.find(
            (m) => m.discordId === TEST_USER_ID,
        );
        assert(
            testUser !== undefined,
            `Test user ${TEST_USER_ID} missing from watch-time list`,
        );
        if (testUser) {
            assert(
                testUser.allTimeWatchSeconds >= 120,
                `Expected test user to have >= 120s all-time, got ${testUser.allTimeWatchSeconds}`,
            );
        }
    },
);

console.log(`\nSummary: ${passed} passed, ${failed} failed`);
if (failed > 0) {
    process.exit(1);
}
