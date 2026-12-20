---
name: carwash-deployment-accounts
description: Hosting, accounts and deployment plan (GitHub, Vercel, Cloudflare) and recommended stack for the car cleaning system. Use when choosing infrastructure, setting up repos/CI, deploying, configuring environments, or estimating cost.
---

# Stack & deployment

## Accounts (created by Mohit with the business email; credentials never stored in the repo)
- **GitHub** – source repo, CI (GitHub Actions). 
- **Vercel** – customer website (Next.js) and, if desired, admin web dashboard.
- **Cloudflare** – DNS, and **R2 object storage** for photos (S3-compatible, zero egress fees, lifecycle rules for 30-day expiry).
- Auth for CLI/API tokens: Mohit creates scoped tokens and puts them in platform secrets / local `.env` (gitignored). Never commit tokens; never ask for passwords in chat.

## Recommended stack (to confirm in Phase 1 architecture doc)
- Backend: Node.js + NestJS (or Express) + TypeScript, REST, `node-cron`/pg-boss for jobs (must run in an always-on process, not serverless — Vercel functions are unsuitable for the cron jobs and queue; host the API on a small VPS/container e.g. Railway/Render/Hetzner/Indian VPS).
- DB: PostgreSQL (managed small instance, e.g. Neon/Supabase/Railway, or self-hosted on the VPS with daily backups to R2).
- Android: Kotlin (Jetpack Compose, Room, WorkManager, CameraX, Retrofit) for both apps; shared module for API client.
- Web: Next.js on Vercel.
- Storage: Cloudflare R2.

## Phase 1 decisions (see docs/DECISIONS.md)
- Jobs via `pg-boss` in the always-on API container; photos in R2 with signed URLs; Android = native Kotlin.
- Vercel Hobby is non-commercial only → default website host is Cloudflare Pages; Vercel needs Pro ($20/mo). Mohit to choose (D-4).
- Customer OTP needs an SMS gateway + DLT registration (D-5).
- Migration `backend/migrations/001_init.sql` is the schema source of truth; verify migrations by running them on PGlite (`@electric-sql/pglite` with pg_trgm) or a real Postgres.

## Repo layout
```
backend/  employee-app/  admin-app/  website/  docs/  .claude/skills/
```

## Deployment checklist
Env config documented in `.env.example`; migrations run on deploy; health endpoint; backups + restore test; cron timezone set to Asia/Kolkata; HTTPS everywhere; monthly cost estimate maintained in `docs/COSTS.md`.
