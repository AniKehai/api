# AniKehai API

Stateless Cloudflare Worker API (Hono + Drizzle ORM + Supabase Postgres via Hyperdrive) serving the AniKehai browser extension, anikehai.vercel.app, and the server-exclusive AniKehai Discord bot.

## Stack

- **Runtime**: Bun / Cloudflare Workers
- **Framework**: Hono + Zod
- **Database**: Supabase PostgreSQL via Cloudflare Hyperdrive
- **ORM**: Drizzle ORM
- **Auth**: jose HS256 JWTs (7-day expiry)

## Endpoints

All under `/v1/`:

| Method | Endpoint                 | Auth      | Description                              |
| ------ | ------------------------ | --------- | ---------------------------------------- |
| POST   | `/auth/discord`          | —         | Exchange Discord OAuth token for JWT     |
| PATCH  | `/users/me/preferences`  | JWT       | Update leaderboard opt-in                |
| GET    | `/users/me/stats`        | JWT       | Guild-gated user stats                   |
| POST   | `/watch-time/sync`       | JWT       | Sync watch time (rate limited)           |
| GET    | `/leaderboard`           | —         | Public leaderboard (opt-in + guild only) |
| POST   | `/analytics/ping`        | —         | Anonymous extension heartbeat            |
| GET    | `/stats`                 | —         | Public DAU/WAU                           |
| GET    | `/changelogs`            | —         | List changelogs                          |
| POST   | `/changelogs`            | Admin Key | Create changelog + Discord webhook       |
| GET    | `/bot/users/:id/stats`   | Bot Key   | Bot: user stats                          |
| POST   | `/bot/members/sync`      | Bot Key   | Bot: sync member                         |
| POST   | `/bot/members/reconcile` | Bot Key   | Bot: bulk reconcile                      |

## License

[MIT License](/LICENSE)
