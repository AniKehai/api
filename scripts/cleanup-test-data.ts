import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/node-postgres";
import { Client } from "pg";
import * as schema from "../src/db/schema";

const DATABASE_URL = process.env.DATABASE_URL;

if (!DATABASE_URL) {
    console.error(
        "Missing DATABASE_URL. Run with: bun --env-file=.dev.vars run scripts/cleanup-test-data.ts",
    );
    process.exit(1);
}

const TEST_USER_ID = "999999999999999999";
const TEST_INSTALL_ID = "11111111-1111-4111-8111-111111111111";
const TEST_CHANGELOG_VERSION = "0.0.0-e2e-test";

const client = new Client({ connectionString: DATABASE_URL });
await client.connect();

try {
    const db = drizzle(client, { schema });

    const deletedStats = await db
        .delete(schema.userWatchStats)
        .where(eq(schema.userWatchStats.discordId, TEST_USER_ID))
        .returning({ periodType: schema.userWatchStats.periodType });

    const deletedUsers = await db
        .delete(schema.users)
        .where(eq(schema.users.discordId, TEST_USER_ID))
        .returning({ discordId: schema.users.discordId });

    const deletedHeartbeats = await db
        .delete(schema.installHeartbeats)
        .where(eq(schema.installHeartbeats.installId, TEST_INSTALL_ID))
        .returning({ installId: schema.installHeartbeats.installId });

    const deletedDailyInstalls = await db
        .delete(schema.dailyActiveInstalls)
        .where(eq(schema.dailyActiveInstalls.installId, TEST_INSTALL_ID))
        .returning({ dateUtc: schema.dailyActiveInstalls.dateUtc });

    const deletedChangelogs = await db
        .delete(schema.changelogs)
        .where(eq(schema.changelogs.version, TEST_CHANGELOG_VERSION))
        .returning({ version: schema.changelogs.version });

    console.log("Cleanup complete:");
    console.log(
        `- user_watch_stats:      ${deletedStats.length} row(s) removed`,
    );
    console.log(
        `- users:                 ${deletedUsers.length} row(s) removed`,
    );
    console.log(
        `- install_heartbeats:    ${deletedHeartbeats.length} row(s) removed`,
    );
    console.log(
        `- daily_active_installs: ${deletedDailyInstalls.length} row(s) removed`,
    );
    console.log(
        `- changelogs:            ${deletedChangelogs.length} row(s) removed`,
    );
} finally {
    await client.end();
}
