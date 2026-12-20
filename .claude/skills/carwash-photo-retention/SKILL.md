---
name: carwash-photo-retention
description: Photo storage, 30-day auto-deletion at 2 AM IST, retention holds, offline upload and idempotency for service records. Use when working on photo upload, storage, cleanup job, storage dashboard, or service-record sync.
---

# Photos & retention

## Upload / offline (employee app)
- 1–2 photos in-app camera, preview, retake, confirm. Create service record: service ID, customer, vehicle, employee, society, **server** timestamp, service type, photo keys, optional GPS.
- Offline: persist record + photos locally (Room + files), WorkManager retry, status shown, **idempotency key** per record so retries never duplicate. Never lose a completed record.
- Compress client-side; backend generates thumbnail; store originals + variants under predictable keys.
- Photo URLs are private/signed and short-lived.

## Retention
- Default 30 days (configurable) from server `uploaded_at` → `deletion_due_at`.
- Daily cron 02:00 Asia/Kolkata: find due photos (not on hold) → delete original, compressed, thumbnail from storage → set deletion_status=DELETED, deleted_at → log counts/failures → retry failures. Idempotent (missing object counts as deleted). Use bucket lifecycle rules as a backup.
- NEVER delete service_records. UI shows "Photo unavailable – automatically deleted after 30 days."
- Retention hold: authorized admin only, requires reason, audited, visible; does not silently change the policy.
- Admin storage dashboard: total uploaded, storage used, today's uploads, retained, auto-deleted, pending, failed, monthly estimate. Manual trigger: POST /api/admin/photos/cleanup.

## Acceptance tests
10-day and 29-day photos accessible; 31-day photo deleted; record/date/time/employee still visible incl. on customer website; failed deletion logged and retried; held photo skipped.

## Backend (Phase 8, done)
`src/photos.ts` + `routes/photos.ts`; job wired in `jobs.ts` (needs storage passed to `startScheduler`). Tested with in-memory storage only.

## Employee app notes (Phase 3, UNCOMPILED)
`employee-app/` saves record + photos locally (Room + app files dir) first; `UploadWorker` creates the service (idempotency key) then uploads each photo (per-photo idempotency key). Retry on network/5xx/401/408/429; other 4xx -> FAILED visible in the Uploads screen. Local files deleted 24 h after DONE. Not yet built or run on a device.
