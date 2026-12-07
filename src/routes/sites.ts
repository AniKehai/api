import { Hono } from "hono";
import type { Bindings } from "../env";

const sitesRoute = new Hono<{ Bindings: Bindings }>();

const SUPPORTED_SITES = [
    { key: "anigum", displayName: "AniGum", domains: ["anigum.com"] },
    { key: "anikoto", displayName: "AniKoto", domains: ["anikoto.com"] },
    { key: "animepahe", displayName: "Animepahe", domains: ["animepahe.com"] },
    { key: "animex", displayName: "AnimeX", domains: ["animex.cc"] },
    {
        key: "aniwatch",
        displayName: "AniWatch",
        domains: ["aniwatchtv.to", "aniwatch.me"],
    },
    { key: "aniwave", displayName: "AniWave", domains: ["aniwave.to"] },
    { key: "banime", displayName: "B-Anime", domains: ["banime.moe"] },
    { key: "hianime", displayName: "HiAnime", domains: ["hianime.to"] },
    { key: "kaa", displayName: "Kaa", domains: ["kaa.lt"] },
    { key: "miruro-v2", displayName: "Miruro v2", domains: ["miruro.tv"] },
    { key: "miruro", displayName: "Miruro", domains: ["miruro.org"] },
    { key: "myanimex", displayName: "MyAnimeX", domains: ["myanimex.app"] },
    { key: "reanime", displayName: "ReAnime", domains: ["reanime.online"] },
    { key: "voiranime", displayName: "VoirAnime", domains: ["voiranime.com"] },
] as const;

sitesRoute.get("/sites", async (c) => {
    const sites = SUPPORTED_SITES.map((site) => ({
        key: site.key,
        displayName: site.displayName,
        domains: site.domains,
    }));

    return c.json({ sites }, 200, {
        "Cache-Control": "public, max-age=86400, stale-while-revalidate=172800",
    });
});

export default sitesRoute;
