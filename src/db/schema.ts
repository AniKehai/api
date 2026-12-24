import { sql } from "drizzle-orm";
import {
    boolean,
    check,
    index,
    integer,
    jsonb,
    pgTable,
    primaryKey,
    serial,
    text,
    timestamp,
    uuid,
} from "drizzle-orm/pg-core";

export const users = pgTable(
    "users",
    {
        discordId: text("discord_id").primaryKey(),
        username: text("username").notNull(),
        globalName: text("global_name"),
        avatarHash: text("avatar_hash"),
        leaderboardOptIn: boolean("leaderboard_opt_in")
            .notNull()
            .default(false),
        isGuildMember: boolean("is_guild_member").notNull().default(false),
        guildCheckedAt: timestamp("guild_checked_at", { withTimezone: true }),
        pendingTierSeconds: integer("pending_tier_seconds"),
        lastSyncedAt: timestamp("last_synced_at", { withTimezone: true }),
        createdAt: timestamp("created_at", { withTimezone: true })
            .defaultNow()
            .notNull(),
        updatedAt: timestamp("updated_at", { withTimezone: true })
            .defaultNow()
            .notNull(),
    },
    (table) => ({
        pendingTierIdx: index("users_pending_tier_idx")
            .on(table.updatedAt)
            .where(sql`"pending_tier_seconds" IS NOT NULL`),
        guildMemberIdx: index("users_guild_member_idx").on(table.isGuildMember),
        optInIdx: index("users_opt_in_idx").on(table.leaderboardOptIn),
    }),
);

export const userWatchStats = pgTable(
    "user_watch_stats",
    {
        discordId: text("discord_id")
            .notNull()
            .references(() => users.discordId, { onDelete: "cascade" }),
        periodType: text("period_type", {
            enum: ["daily", "weekly", "monthly", "all_time"],
        }).notNull(),
        periodKey: text("period_key").notNull(),
        watchSeconds: integer("watch_seconds").notNull().default(0),
        updatedAt: timestamp("updated_at", { withTimezone: true })
            .defaultNow()
            .notNull(),
    },
    (table) => ({
        pk: primaryKey({
            columns: [table.discordId, table.periodType, table.periodKey],
        }),
        leaderboardIdx: index("user_watch_stats_leaderboard_idx").on(
            table.periodType,
            table.periodKey,
            table.watchSeconds,
        ),
    }),
);

export const installHeartbeats = pgTable(
    "install_heartbeats",
    {
        installId: uuid("install_id").primaryKey().defaultRandom(),
        browser: text("browser"),
        extensionVersion: text("extension_version"),
        os: text("os"),
        lastSite: text("last_site"),
        lastSeenAt: timestamp("last_seen_at", { withTimezone: true })
            .defaultNow()
            .notNull(),
        createdAt: timestamp("created_at", { withTimezone: true })
            .defaultNow()
            .notNull(),
    },
    (table) => ({
        lastSeenIdx: index("install_heartbeats_last_seen_idx").on(
            table.lastSeenAt,
        ),
    }),
);

export const dailyActiveInstalls = pgTable(
    "daily_active_installs",
    {
        installId: uuid("install_id").notNull(),
        dateUtc: text("date_utc").notNull(),
    },
    (table) => ({
        pk: primaryKey({ columns: [table.installId, table.dateUtc] }),
        dateIdx: index("daily_active_installs_date_idx").on(table.dateUtc),
    }),
);

export const changelogs = pgTable(
    "changelogs",
    {
        id: serial("id").primaryKey(),
        version: text("version").unique().notNull(),
        title: text("title").notNull(),
        publishedAt: timestamp("published_at", { withTimezone: true })
            .defaultNow()
            .notNull(),
        changes: jsonb("changes")
            .$type<{ added: string[]; fixed: string[]; improved: string[] }>()
            .notNull(),
    },
    (table) => ({
        publishedAtIdx: index("changelogs_published_at_idx").on(
            table.publishedAt,
        ),
    }),
);

export const faqs = pgTable("faqs", {
    id: serial("id").primaryKey(),
    question: text("question").notNull(),
    answer: text("answer").notNull(),
    sortOrder: integer("sort_order").notNull().default(0),
});
export const sites = pgTable("sites", {
    key: text("key").primaryKey(),
    displayName: text("display_name").notNull(),
    domains: jsonb("domains").$type<string[]>().notNull(),
});
export const announcement = pgTable(
    "announcement",
    {
        id: integer("id").primaryKey(),
        message: text("message").notNull(),
        level: text("level", {
            enum: ["info", "warning", "success"],
        }).notNull(),
        href: text("href"),
        active: boolean("active").notNull(),
        updatedAt: timestamp("updated_at", { withTimezone: true })
            .defaultNow()
            .notNull(),
    },
    (table) => [
        check("announcement_singleton", sql`${table.id} = 1`),
        check(
            "announcement_level",
            sql`${table.level} IN ('info','warning','success')`,
        ),
    ],
);

// One high-water mark per extension installation and account, not one row per sync.
export const watchStreams = pgTable(
    "watch_streams",
    {
        discordId: text("discord_id")
            .notNull()
            .references(() => users.discordId, { onDelete: "cascade" }),
        streamId: uuid("stream_id").notNull(),
        sequence: integer("sequence").notNull(),
        addedSeconds: integer("added_seconds").notNull(),
    },
    (t) => [primaryKey({ columns: [t.discordId, t.streamId] })],
);
