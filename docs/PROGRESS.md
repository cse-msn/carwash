# Progress

| Phase | Status |
|---|---|
| Skills created (8 project skills in `.claude/skills/`) | Done |
| 1 Architecture + DB | **Approved by Mohit 2026-12-20.** `docs/ARCHITECTURE.md`, `docs/API.md` (design only), `docs/COSTS.md`, `docs/DECISIONS.md`, `backend/migrations/001_init.sql` |
| 2 Backend | **Implemented and tested (31 API tests, real PostgreSQL)** – see below. Not yet deployed |
| 3 Employee Android app | **Code written, NEVER COMPILED OR RUN** (no Java/Android SDK on this PC). Mohit must build in Android Studio - see `employee-app/README.md`. Counts as untested. |
| 4 Payments + billing | **Implemented and tested (23 new tests, 54 total, real PostgreSQL)** - see below. Not deployed. |
| 5 WhatsApp reminders | **Implemented and tested (20 new tests, 74 total, real PostgreSQL)** - see below. Not deployed. |
| 6 Admin app | **Built into the same app (role-based login), compiles; NOT run on a device.** Done: dashboard, customer search, outstanding list, ledger, record/reverse payment, WhatsApp reminder queue, add/edit customer (+society, vehicles, package/price/allowance), employee add/edit/deactivate/reset password, cleaning photo viewing (tap to enlarge). Phase 6 is considered COMPLETE. Mohit decided NOT to build: template editor screen, CSV/Excel import, xlsx export, export buttons (CSV export endpoints stay on the backend, unused by the app). |
| 7 Customer website | Built: backend `/api/public` (tested, 86 tests total) + static site in `website/` (JS syntax-checked only; NOT run in a browser, not deployed) |
| 8 Photo retention | Backend done and tested (95 tests total, in-memory storage): 02:00 IST cleanup job, manual run, holds, storage stats. NOT tested against real R2; no Android/admin UI screen for it yet |
| 9 Testing + deployment | Not started |

## Verified so far
- `001_init.sql` executes cleanly on PostgreSQL (PGlite WASM, with pg_trgm/citext): 25 tables created.
- Append-only triggers reject UPDATE on payments and DELETE on billing_entries.
- Vehicle registration CHECK rejects non-normalized plates.
- `customer_balances` view: ₹1,200 billed − ₹500 paid = ₹700 outstanding.
- Substring "202" matches flats in different buildings.
## Not verified
Performance at scale. (Earlier note superseded: the schema now also runs on a real PostgreSQL server via the Phase 2 tests.) `docs/API.md` still lists endpoints for later phases that are not implemented yet.

## Phase 2 – what exists and was tested (30 passing tests, real PostgreSQL server, no mocks)
Auth (employee/admin login, rotating refresh, logout, disabled accounts, brute-force rate limit, cross-role token rejection, argon2id) ·
customer search (flat in every building, building+flat, partial mobile, vehicle plate any format, name, society, SQL/LIKE-injection safe, masked mobile) ·
service records (server timestamp, idempotent incl. 10 concurrent retries, key-reuse conflict, same-day warning) ·
photo upload (image validation, re-encode/EXIF strip, thumbnail, 30-day due date, idempotent, max 3, ownership, signed URLs, tamper-proof) ·
history (newest-first, keyset pagination w/o gaps, deleted-photo message) ·
admin (customers+vehicles+subscription with negotiated price, audit log, duplicate-plate rollback, per-admin permissions, employee management).
## Phase 2 – NOT done / not verified
Not deployed anywhere; R2/S3 driver written but untested against real R2; no CSV import yet (Phase 4/6); no cleanup job yet (Phase 8); no customer website API yet (Phase 7); load/performance not measured; tests ran on an embedded PostgreSQL 19-beta build, production should use PostgreSQL 16.

## Phase 4 - payments and billing (backend) - tested with real PostgreSQL
Monthly billing (idempotent, price from the subscription, skips ended/future/inactive) + in-process scheduler (`src/jobs.ts`) ·
payments (partial, back-dated, future date rejected, 2-decimal validation, per-customer row lock: 5 concurrent payments all applied exactly once) ·
reversal (append-only adjustment, only once, audit log) · manual signed adjustments · ledger with running balance ·
store services with monthly complimentary allowance (6 racing requests on a 4-allowance customer -> exactly 4 free) ·
outstanding list (filters/sort) · dashboard (agrees with ledger) · CSV export (formula-injection safe) · permissions (`payments`, `reverse_payment`, `dashboard`).
### Phase 4 - not done / not verified
Excel (.xlsx) export (CSV opens in Excel; xlsx still to do) · CSV/Excel IMPORT (Phase 6) · missed-cleaning report · scheduler only fires on an always-on host (not free Render) · no admin UI yet (Phase 6).
### Phase 3 - employee Android app
Code only: never compiled, never run on a phone. Pure-function unit tests are written but unrun. See `employee-app/README.md`.

## Phase 5 - WhatsApp reminders (implemented, tested on API level)
**Built:** migration `003_reminders.sql` (100 unique templates: EN 40 / HI 30 / MR 30, 7 tones, placeholders only from the 6 allowed; plus `skip_reason`, `template_text`, `failed_at` columns), `src/reminders.ts`, `src/routes/reminders.ts`, REMINDER_QUEUE job in the scheduler (once per IST day, at/after `reminder_settings.scheduled_time`).
**Tested (20 tests):** exactly 100 unique templates and counts; placeholder validation; duplicate rejection; deactivate-not-delete with audit; CSV export; permissions (403 limited admin, 401 employee); eligibility (opt-out, disabled, paused, below minimum, zero balance, global switch); idempotent generation; claim renders message in the customer's language with a correct wa.me URL; one open claim per admin and no double hand-out under concurrency; expired claim (15 min) re-claimed; only the claimer can act (403); final states cannot change (409); auto-skip when the customer paid after the queue was built, and the CURRENT balance is used; the previous template is not reused for the same customer (12 consecutive days); skip/fail reasons; history; preferences (pause/language); settings; scheduler runs once and not before the set time.
**Not done / caveats:**
- The admin Android screen for this queue is Phase 6; only the API exists now.
- Nothing was ever sent through WhatsApp - the flow opens a wa.me link and the admin confirms manually. Delivery is never known.
- Hindi and Marathi texts were machine-written and **need a native-speaker review** before real use.
- `business_name` is still the placeholder "Car Cleaning Service" until Mohit gives the real one.
- The scheduler needs an always-on host; it does not fire on a sleeping free tier (use "Run now" there).
- Production database MUST be UTF8 (Hindi/Marathi text and the rupee sign); the test cluster is now initialised with UTF8 explicitly.
- Test files share one database and now run in a fixed order (`test/sequencer.ts`); reminders runs last because it zeroes balances.

## Employee app build status (updated after Android SDK install)
- **Compiles and builds a debug APK** (`employee-app/app/build/outputs/apk/debug/app-debug.apk`, ~14 MB). The 4 pure-function unit tests pass.
- Build needs **JDK 17** (Android Studio's bundled JBR is Java 25, which this Kotlin/AGP version cannot read) - Android Studio sets this itself via Gradle JDK settings; for CLI use a JDK 17. Fix applied: removed meaningless `@Volatile` in TokenStore; compileSdk is 36 (SDK platform 34 was not installed).
- **Still NOT run on an emulator or a phone.** UI, camera, offline queue, WorkManager upload and the wa.me share have never been exercised. Use the checklist in `employee-app/README.md`.
