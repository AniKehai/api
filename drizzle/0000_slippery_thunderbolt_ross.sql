CREATE TABLE "changelogs" (
	"id" serial PRIMARY KEY NOT NULL,
	"version" text NOT NULL,
	"title" text NOT NULL,
	"published_at" timestamp with time zone DEFAULT now() NOT NULL,
	"changes" jsonb NOT NULL,
	CONSTRAINT "changelogs_version_unique" UNIQUE("version")
);
--> statement-breakpoint
CREATE TABLE "daily_active_installs" (
	"install_id" uuid NOT NULL,
	"date_utc" text NOT NULL,
	CONSTRAINT "daily_active_installs_install_id_date_utc_pk" PRIMARY KEY("install_id","date_utc")
);
--> statement-breakpoint
CREATE TABLE "install_heartbeats" (
	"install_id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"browser" text,
	"extension_version" text,
	"os" text,
	"last_site" text,
	"last_seen_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "user_watch_stats" (
	"discord_id" text NOT NULL,
	"period_type" text NOT NULL,
	"period_key" text NOT NULL,
	"watch_seconds" integer DEFAULT 0 NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "user_watch_stats_discord_id_period_type_period_key_pk" PRIMARY KEY("discord_id","period_type","period_key")
);
--> statement-breakpoint
CREATE TABLE "users" (
	"discord_id" text PRIMARY KEY NOT NULL,
	"username" text NOT NULL,
	"global_name" text,
	"avatar_hash" text,
	"leaderboard_opt_in" boolean DEFAULT true NOT NULL,
	"is_guild_member" boolean DEFAULT false NOT NULL,
	"guild_checked_at" timestamp with time zone,
	"last_synced_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "user_watch_stats" ADD CONSTRAINT "user_watch_stats_discord_id_users_discord_id_fk" FOREIGN KEY ("discord_id") REFERENCES "public"."users"("discord_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "changelogs_published_at_idx" ON "changelogs" USING btree ("published_at");--> statement-breakpoint
CREATE INDEX "daily_active_installs_date_idx" ON "daily_active_installs" USING btree ("date_utc");--> statement-breakpoint
CREATE INDEX "install_heartbeats_last_seen_idx" ON "install_heartbeats" USING btree ("last_seen_at");--> statement-breakpoint
CREATE INDEX "user_watch_stats_leaderboard_idx" ON "user_watch_stats" USING btree ("period_type","period_key","watch_seconds");--> statement-breakpoint
CREATE INDEX "users_guild_member_idx" ON "users" USING btree ("is_guild_member");--> statement-breakpoint
CREATE INDEX "users_opt_in_idx" ON "users" USING btree ("leaderboard_opt_in");