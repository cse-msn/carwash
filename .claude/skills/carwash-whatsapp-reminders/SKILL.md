---
name: carwash-whatsapp-reminders
description: Daily 10 AM IST WhatsApp payment reminder queue, wa.me flow, 100-template library and random selection. Use when working on reminders, templates, the admin queue, WorkManager sync, or employee wa.me sharing.
---

# WhatsApp reminders (wa.me, manual confirmation)

## Compliance boundaries
- Use only `https://wa.me/91XXXXXXXXXX?text=<URL-encoded>`. No Meta Cloud API, no accessibility/UI automation, no simulated activity, no anti-ban logic.
- Never claim delivery. Status comes from explicit admin action: SENT / SKIPPED / FAILED. Log every attempt (opened_at, admin_confirmed_sent_at, processed_by, template_id, outstanding_amount).
- Cancelled WhatsApp (employee photo share too) must not affect the saved cleaning record.

## Backend queue
- Cron 10:00 Asia/Kolkata (time configurable in reminder_settings) generates the queue even if the phone is off.
- Eligible: outstanding > 0, whatsapp_opt_in, reminder_enabled, not paused (paused_until). Use the real current outstanding (see carwash-payments-ledger). Zero balance → stop automatically; partial payment → next reminder shows remaining.
- Claim atomically (`SELECT ... FOR UPDATE SKIP LOCKED` or equivalent) so two admins never get the same reminder.
- Endpoints: GET /api/reminders/queue, POST /api/reminders/claim, /:id/confirm-sent, /:id/skip, POST /api/reminders/run, GET /api/reminders/history.

## Templates
- Exactly 100 unique templates in Postgres (EN, HI, MR mix; formal/friendly/short/etc.; respectful, never threatening). Placeholders: `{{customer_name}} {{society_name}} {{flat_number}} {{package_name}} {{outstanding_amount}} {{business_name}}`.
- Seed file + CSV export. Validate count = 100, uniqueness, all placeholders valid, in a test.
- Selection: random among active templates in customer's preferred language; avoid the template used for that customer last time; record template_id. Admin may edit text before opening WhatsApp.
- Admin CRUD, enable/disable, filter by language/tone, preview.

## Admin app UX
One customer at a time: name, flat, society, mobile, amount, language, message, OPEN WHATSAPP / SENT / SKIP, progress "Customer 5 of 32", pause/resume, Run Now. Android WorkManager syncs and notifies; timing is best-effort (battery optimization can delay).

## Employee completion message
"Hello! Your car cleaning has been completed.\nDate: {{date}}\nTime: {{time}}\nVehicle: {{vehicle_number}}\n\nThank you for choosing us!" — photo via Android share sheet; employee confirms send.

## Implementation notes (Phase 5, done)
- Code: `backend/src/reminders.ts`, `backend/src/routes/reminders.ts` (`/api/reminders`, `/api/admin/reminder-templates|reminder-settings`), job in `jobs.ts`. Permission key `reminders`.
- Templates live in `migrations/003_reminders.sql` (generated once by `scripts/gen-templates.mjs`; the .sql is the source of truth - edit via the admin API, not by regenerating). 100 total: EN 40, HI 30, MR 30. HI/MR need native review.
- Text is rendered at claim time with the current balance; claim expires after 15 min; one open claim per admin; SKIP LOCKED prevents double hand-out. Missing prefs row = opted in, English.
- Never claim delivery: SENT means "admin confirmed they pressed send".
- Tests: `backend/test/reminders.test.ts`. Test files run in fixed order (`test/sequencer.ts`); DB must be UTF8.
