# Free-tier test deployment (for testing only)

| Piece | Free option | Caveat |
|---|---|---|
| API | Render free Web Service (Docker, `backend/Dockerfile`) | Sleeps after ~15 min idle (cold start ~30–60 s). **Scheduled jobs (10 AM / 2 AM) will NOT run while asleep** – acceptable for testing, not for production. |
| Database | Neon free Postgres | Small storage; may suspend when idle. Use the pooled connection string as DATABASE_URL. |
| Photos | Cloudflare R2 (10 GB free) | Needs R2 enabled (card may be requested). For a first smoke test use `STORAGE_DRIVER=local` (files vanish on redeploy). |
| Website | Cloudflare Pages | Phase 7 |

Env vars to set on Render: DATABASE_URL, JWT_SECRET, FILE_SIGNING_SECRET (random ≥32 chars), NODE_ENV=production, STORAGE_DRIVER, S3_* (R2), PUBLIC_BASE_URL, CORS_ORIGINS, SUPER_ADMIN_* (for the one-time seed). Never commit these; set them in the Render dashboard.
Production later: always-on VPS (see DECISIONS D-1).
