---
name: carwash-database-conventions
description: PostgreSQL schema, migration, indexing and search conventions for the car cleaning system. Use when creating or changing tables, migrations, queries, or the customer search API.
---

# Database conventions (PostgreSQL)

## Tables (from master spec)
employees, admin_users, societies, customers, vehicles, packages, customer_subscriptions, billing_entries, payments, payment_adjustments, service_records, service_photos, store_transactions, reminder_templates, reminder_settings, customer_reminder_preferences, whatsapp_reminder_logs, audit_logs.

## Rules
- Normalized, with foreign keys and indexes. Migrations are versioned, forward-only files in `backend/migrations/`; never edit an applied migration.
- Money: `NUMERIC(12,2)` in INR (or integer paise) — never float.
- Timestamps: `timestamptz`, server-generated (`now()`); display in Asia/Kolkata.
- Flat identity = (society_id, building_number, flat_number). Flat number alone is NOT unique.
- Customers can have many vehicles and a primary + alternative mobile. Registration numbers normalized (uppercase, no spaces) and unique among active vehicles.
- Prices/complimentary counts live on `customer_subscriptions` (negotiated_price), not in code.
- Soft-state via `status` columns; no hard deletes of customers, payments, services, employees.
- `service_records.idempotency_key` UNIQUE (offline retries must not duplicate).
- `service_photos`: deletion_status (ACTIVE/PENDING/DELETED/FAILED), deletion_due_at, deleted_at, retention_hold.
- Financial writes always inside a transaction.

## Search (employee app)
`GET /api/customers/search?q=` matches society, building, flat, mobile (partial anywhere), customer name, vehicle reg. Use `pg_trgm` GIN indexes + `ILIKE`. Query "202" must return every building's 202. Return masked mobile only. Limit results (e.g. 25). Client debounces ~300 ms.

## Seeds
No production mock data. Seed only: packages, store service prices, reminder_settings defaults, the 100 reminder templates, initial Super Admin (password from env at bootstrap).

## Backend dev notes (Phase 2)
- Migrations: `backend/migrations/NNN_name.sql`, applied by `src/migrate.ts` (advisory lock, `schema_migrations`). Add new files; never edit applied ones.
- Express 5: no inline regex route params; use `numericId(router)` from `src/util/params.ts`.
- pg parsers: NUMERIC -> string, BIGINT -> number.
- Tests: `npm test` in `backend/` boots a real embedded PostgreSQL. On Windows run from an UPPERCASE drive path (PowerShell) or Vitest breaks. Dummy data: `scripts/seed-dev.ts` only.
