# AniKehai API

Stateless Cloudflare Worker API (Hono + Drizzle ORM + Supabase Postgres via Hyperdrive) serving the AniKehai browser extension, anikehai.vercel.app, and the server-exclusive AniKehai Discord bot.

## Folder Map

- `src/db` — Database schema, per-request pg client factory, Drizzle instance
- `src/lib` — Shared utilities: auth (JWT, middlewares), Discord API, stats helpers, errors & rate limiting
- `src/routes` — Feature routes mounted under `/v1/`: auth, users, watch-time, leaderboard, analytics, changelogs, bot

## Commands

```bash
bun run dev          # Start wrangler dev server
bun run check        # Biome lint & format
bun run typecheck    # TypeScript strict check
bun run db:generate  # Generate Drizzle migrations
bun run db:migrate   # Apply migrations
bun run deploy       # Deploy to Cloudflare Workers
bun run typegen      # Generate Cloudflare bindings types
```

## Do

- Use Zod validation on all inputs and env vars
- Narrow types safely (no `!` non-null assertions)
- Use `crypto.subtle.timingSafeEqual` for secret comparisons
- Check `PLAN.md` and execute only one unchecked phase at a time
- Run verification commands after each phase

## Do Not

- Never use TypeScript `!` non-null assertions
- Never store raw Discord OAuth access tokens
- Never expose watch stats of non-guild members or opted-out users on public leaderboards
- Never auto-commit
