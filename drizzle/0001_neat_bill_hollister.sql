CREATE TABLE "announcement" (
	"id" integer PRIMARY KEY NOT NULL,
	"message" text NOT NULL,
	"level" text NOT NULL,
	"href" text,
	"active" boolean NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "announcement_singleton" CHECK ("announcement"."id" = 1),
	CONSTRAINT "announcement_level" CHECK ("announcement"."level" IN ('info','warning','success'))
);
--> statement-breakpoint
CREATE TABLE "faqs" (
	"id" serial PRIMARY KEY NOT NULL,
	"question" text NOT NULL,
	"answer" text NOT NULL,
	"sort_order" integer DEFAULT 0 NOT NULL
);
--> statement-breakpoint
CREATE TABLE "sites" (
	"key" text PRIMARY KEY NOT NULL,
	"display_name" text NOT NULL,
	"domains" jsonb NOT NULL
);

--> statement-breakpoint
INSERT INTO sites (key, display_name, domains) VALUES
('anigum','AniGum','["anigum.com"]'::jsonb),
('anikoto','AniKoto','["anikoto.com"]'::jsonb),
('animepahe','Animepahe','["animepahe.com"]'::jsonb),
('animex','AnimeX','["animex.cc"]'::jsonb),
('aniwatch','AniWatch','["aniwatchtv.to", "aniwatch.me"]'::jsonb),
('aniwave','AniWave','["aniwave.to"]'::jsonb),
('banime','B-Anime','["banime.moe"]'::jsonb),
('hianime','HiAnime','["hianime.to"]'::jsonb),
('kaa','Kaa','["kaa.lt"]'::jsonb),
('miruro-v2','Miruro v2','["miruro.tv"]'::jsonb),
('miruro','Miruro','["miruro.org"]'::jsonb),
('myanimex','MyAnimeX','["myanimex.app"]'::jsonb),
('reanime','ReAnime','["reanime.online"]'::jsonb),
('voiranime','VoirAnime','["voiranime.com"]'::jsonb)
ON CONFLICT (key) DO NOTHING;
