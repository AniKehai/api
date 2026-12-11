import { sql } from "drizzle-orm";
import {
    getPeriodKey,
    type PeriodType,
    type UserPeriodStat,
    type UserStats,
} from "../lib/stats";
import type { Db } from ".";

// One row per current period, including periods with no watch time.
// Count only eligible users strictly ahead, so tied users share a rank.
export async function getUserStats(
    db: Db,
    discordId: string,
    now = new Date(),
): Promise<UserStats> {
    const keys = (["daily", "weekly", "monthly", "all_time"] as const).map(
        (period) => sql`(${period}::text, ${getPeriodKey(period, now)}::text)`,
    );
    const result = await db.execute<
        { [K in keyof UserPeriodStat]: UserPeriodStat[K] } & {
            period: PeriodType;
        }
    >(sql`
        SELECT p.period, p.key AS "periodKey", coalesce(s.watch_seconds, 0) AS "watchSeconds",
            CASE WHEN s.watch_seconds > 0 THEN 1 + (
                SELECT count(*)::int FROM user_watch_stats ahead
                JOIN users u ON u.discord_id = ahead.discord_id
                WHERE ahead.period_type = p.period AND ahead.period_key = p.key
                  AND ahead.watch_seconds > s.watch_seconds
                  AND u.is_guild_member AND u.leaderboard_opt_in
            ) END AS rank
        FROM (VALUES ${sql.join(keys, sql`, `)}) AS p(period,key)
        LEFT JOIN user_watch_stats s ON s.discord_id = ${discordId}
            AND s.period_type = p.period AND s.period_key = p.key
    `);
    function read(period: PeriodType): UserPeriodStat {
        const row = result.rows.find((entry) => entry.period === period);
        if (!row) throw new Error("Missing statistics period");
        return {
            periodKey: row.periodKey,
            watchSeconds: row.watchSeconds,
            rank: row.rank,
        };
    }
    return {
        daily: read("daily"),
        weekly: read("weekly"),
        monthly: read("monthly"),
        allTime: read("all_time"),
    };
}
