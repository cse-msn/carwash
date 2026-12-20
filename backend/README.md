# Car Cleaning – Backend (Phase 2)

Node 20+ / Express 5 / TypeScript (run with tsx) / PostgreSQL 14+.

## Run locally
```
cp .env.example .env        # set DATABASE_URL (a local Postgres) and secrets
npm install
npm run migrate             # applies migrations/*.sql
npm run seed:dev            # DUMMY data only (refuses to run when NODE_ENV=production)
npm run dev
```
Dummy logins (seed:dev): admin `9000000001`, limited admin `9000000002`, employees `9000000101`–`9000000107`; password `Test@12345`.

Production: `npm run seed:prod` creates the first Super Admin from SUPER_ADMIN_* env vars; then add the 7 employees via `POST /api/admin/employees`.

## Tests (real PostgreSQL, no mocks)
```
npm test
```
`test/globalSetup.ts` boots a throw-away PostgreSQL server (embedded-postgres), applies the migrations and runs the API tests against it.
**Windows note:** run from a shell whose working directory uses an uppercase drive letter (e.g. PowerShell `C:\...`); with `c:\...` Vitest loads twice and fails with "failed to find the current suite".

## Layout
`src/routes/*` HTTP routes · `src/auth/*` passwords, tokens, middleware · `src/storage/*` local + S3/R2 photo storage · `migrations/*.sql` forward-only schema · `scripts/*` seeds.
