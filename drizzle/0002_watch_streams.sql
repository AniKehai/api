CREATE TABLE "watch_streams" (
	"discord_id" text NOT NULL,
	"stream_id" uuid NOT NULL,
	"sequence" integer NOT NULL,
	"added_seconds" integer NOT NULL,
	CONSTRAINT "watch_streams_discord_id_stream_id_pk" PRIMARY KEY("discord_id","stream_id")
);
--> statement-breakpoint
ALTER TABLE "watch_streams" ADD CONSTRAINT "watch_streams_discord_id_users_discord_id_fk" FOREIGN KEY ("discord_id") REFERENCES "public"."users"("discord_id") ON DELETE cascade ON UPDATE no action;