export const ALL_TIME_KEY = "all_time";

export function getDailyKey(date = new Date()): string {
    return date.toISOString().slice(0, 10);
}

export function getWeeklyKey(date = new Date()): string {
    const d = new Date(date);
    d.setUTCHours(0, 0, 0, 0);
    const day = d.getUTCDay();
    const diff = (day + 6) % 7;
    d.setUTCDate(d.getUTCDate() - diff);
    const year = d.getUTCFullYear();
    const _week = Math.ceil((d.getUTCDate() + 6) / 7);
    const firstThursday = new Date(Date.UTC(year, 0, 4));
    const weekNumber = Math.ceil(
        ((d.getTime() - firstThursday.getTime()) / 86400000 +
            firstThursday.getUTCDay() +
            1) /
            7,
    );
    return `${year}-W${String(weekNumber).padStart(2, "0")}`;
}

export function getMonthlyKey(date = new Date()): string {
    return date.toISOString().slice(0, 7);
}

export type PeriodType = "daily" | "weekly" | "monthly" | "all_time";

export function getPeriodKey(type: PeriodType, date = new Date()): string {
    switch (type) {
        case "daily":
            return getDailyKey(date);
        case "weekly":
            return getWeeklyKey(date);
        case "monthly":
            return getMonthlyKey(date);
        case "all_time":
            return ALL_TIME_KEY;
    }
}

export interface UserPeriodStat {
    periodKey: string;
    watchSeconds: number;
    rank: number | null;
}

export interface UserStats {
    daily: UserPeriodStat;
    weekly: UserPeriodStat;
    monthly: UserPeriodStat;
    allTime: UserPeriodStat;
}

export interface LeaderboardEntry {
    discordId: string;
    username: string;
    globalName: string | null;
    avatarHash: string | null;
    watchSeconds: number;
    rank: number;
}
