# Architecture (Phase 1 – for approval)

## 1. Workflow understood
1. Employee opens app → types flat/mobile/name/vehicle → picks customer → **TAKE TODAY'S PHOTO** → 1–2 photos → saved locally first, uploaded with an idempotency key → server stamps the time and creates the service record → app offers a wa.me message + Android share of the photo (employee presses Send).
2. Admin records payments against a flat; the ledger (billing − payments ± adjustments) gives the outstanding balance.
3. 10:00 IST the backend builds the reminder queue for customers with balance > 0; an admin works through it one customer at a time (Open WhatsApp → press Send in WhatsApp → confirm SENT/SKIP).
4. 02:00 IST the backend deletes photos older than 30 days; service records stay forever.
5. Customers check history on the website after OTP verification.

## 2. Diagram
```mermaid
flowchart LR
  EA[Employee Android app] -->|HTTPS REST| API
  AA[Admin Android app] -->|HTTPS REST| API
  WEB[Customer website - Next.js] -->|HTTPS REST| API
  API[Backend API + scheduler\nNode.js / NestJS] --> PG[(PostgreSQL)]
  API -->|S3 API, signed URLs| R2[(Cloudflare R2 photos)]
  CRON[In-process jobs: 02:00 cleanup, 10:00 queue, monthly billing, backup] --> API
  AA -.WorkManager sync + notification.-> API
  AA -->|wa.me| WA[WhatsApp on admin phone]
  EA -->|wa.me + share sheet| WA2[WhatsApp on employee phone]
```

## 3. Stack decision
| Layer | Choice | Why |
|---|---|---|
| Backend | Node.js 20 + NestJS + TypeScript | Structure for RBAC/validation/jobs; large talent pool |
| DB | PostgreSQL 16 | Trigram search, row locking (`SKIP LOCKED`), transactions |
| Jobs | `pg-boss` (Postgres-backed queue/cron, tz-aware) | No Redis to pay for; survives restarts; runs in the always-on API process |
| Storage | Cloudflare R2 | S3 API, no egress fees, 10 GB free, lifecycle rules as a backup to app-level deletion |
| Android (both apps) | Kotlin + Jetpack Compose, Room, WorkManager, CameraX, Retrofit | Best offline/camera/background reliability on cheap devices; native is smaller and faster than React Native on low-end phones |
| Website | Next.js | Responsive, SSR; deployed on Cloudflare Pages or Vercel (see DECISIONS D-4) |
| Admin web dashboard | Same Next.js project, `/admin` | Reports, template library, storage dashboard are easier on a large screen |
| Hosting API+DB | Small VPS (India/Singapore region) running Docker (API + Postgres) | Cron jobs need an always-on process; Vercel serverless can't host them |

## 4. Key design decisions
- **Server time is authoritative** for service and photo timestamps; device time stored only as `client_captured_at`.
- **Idempotency**: `service_records.idempotency_key UNIQUE`; the app re-sends the same key on retry; API returns the existing record. Photo upload is `PUT` per `(service_id, photo index)` and also idempotent.
- **Photo flow**: app → API (multipart, size/type checked) → API makes thumbnail (sharp) → stores both in R2 → row in `service_photos`. Reads via short-lived signed URLs (≈5 min). Never public buckets.
- **Ledger**: append-only (`billing_entries`, `payments`, `payment_adjustments`, `audit_logs` have triggers that reject UPDATE/DELETE). Outstanding is the `customer_balances` view. A payment is reversed by an adjustment row (can only be reversed once), always with a reason + audit log.
- **Reminder queue**: one row per customer per day (`UNIQUE(customer_id, queue_date)`) so regeneration is idempotent; admins claim with `FOR UPDATE SKIP LOCKED`; a claim expires after 10 min if the admin abandons it. Template = random among active templates in the customer's language excluding the customer's last-used template.
- **Photo cleanup**: query `deletion_due_at <= now() AND NOT retention_hold AND status IN (ACTIVE, FAILED)`, delete objects (missing object = success), mark DELETED, log in `job_runs`; failures stay FAILED and are retried the next run (and by manual `POST /api/admin/photos/cleanup`). Per-batch commit, so the job is resumable.
- **Auth**: argon2id hashes; short-lived JWT access token (15 min) + hashed refresh session (employees 90 days, admins 30 days) stored in `auth_sessions` so accounts can be force-logged-out. Employee and admin tokens use different audiences. Admin permissions in `admin_users.permissions`; SUPER_ADMIN bypasses.
- **Customer privacy**: website requires OTP; sessions are bound to the verified mobile; responses never reveal whether a number exists.
- **Offline (employee app)**: Room outbox table {record, photo file paths, state PENDING/UPLOADING/DONE/FAILED, key}; WorkManager unique work with exponential backoff and network constraint; photos kept on device until server confirms.
- **Import**: upload CSV/XLSX → parse + validate into `import_batches` (PREVIEW) with row-level errors/duplicate flags → admin reviews → commit in one transaction → error report CSV.

## 5. Limitations (stated honestly)
- wa.me opens a prefilled chat; a human must press Send. Neither app can know whether the message was actually sent — admin confirms manually.
- WorkManager timing is approximate and may be delayed by battery optimisation. The queue itself is generated by the server, so it is never lost; the app only syncs and notifies. Keep the admin phone on charge/with battery optimisation off for the app.
- Photo sharing to WhatsApp uses the Android share sheet; the employee must pick the chat and send.
- Photos can't be recovered after the 30-day deletion (by design).
- GPS needs permission and is unreliable in basements.
- Customer OTP needs an SMS channel (a small per-SMS cost and DLT registration in India) — see DECISIONS D-5.

## 6. Repo layout
```
backend/{src,migrations,seeds,test}  employee-app/  admin-app/  website/  docs/  .claude/skills/
```

## 7. Phase plan
Follows the master prompt: P1 (this doc, migration, API) → P2 backend core → P3 employee app → P4 payments → P5 reminders → P6 admin app → P7 website → P8 retention → P9 testing/deploy. Each phase ends with passing tests, a PROGRESS.md update and skill updates.

## 8. ER overview
```mermaid
erDiagram
  societies ||--o{ customers : has
  customers ||--o{ vehicles : owns
  customers ||--o{ customer_subscriptions : subscribes
  packages ||--o{ customer_subscriptions : defines
  customers ||--o{ billing_entries : charged
  customers ||--o{ payments : pays
  customers ||--o{ payment_adjustments : corrected
  payments ||--o| payment_adjustments : reversed_by
  customers ||--o{ service_records : receives
  vehicles ||--o{ service_records : cleaned
  employees ||--o{ service_records : performs
  service_records ||--o{ service_photos : has
  customers ||--o{ store_transactions : buys
  store_service_types ||--o{ store_transactions : typed
  customers ||--|| customer_reminder_preferences : prefers
  customers ||--o{ whatsapp_reminder_logs : reminded
  reminder_templates ||--o{ whatsapp_reminder_logs : used
  admin_users ||--o{ audit_logs : acts
  admin_users ||--o{ payments : records
```
Full DDL: `backend/migrations/001_init.sql` (validated by executing it on PostgreSQL via PGlite; see PROGRESS.md).
