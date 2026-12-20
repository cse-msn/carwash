---
name: carwash-project-overview
description: Business rules, components, phases and non-negotiable objectives of the Car Cleaning Business Management System (employee app, admin app, customer website, backend). Use at the start of any task in this repo, or when a requirement or business rule is unclear.
---

# Car Cleaning Business Management System – Overview

Owner: Mohit. Small Indian business, INR currency, Asia/Kolkata timezone. Must be economical, reliable, simple to operate. Real working software, never mock data in production. Never claim something works unless it was implemented and tested.

## Business model
- **Society daily cleaning**: Mon–Sat (no Sunday). Basic ₹1,200/mo (1 complimentary store service), Premium ₹1,500/mo (4). Prices and complimentary counts are **per-customer configurable** — never hardcode.
- **Store services**: Regular ₹300, Deep ₹400. Configurable, extensible.
- Scale: 7 employees (more addable), multiple admins, 100–500 vehicles, many societies, many buildings. Same flat number can exist in different buildings (B1-202, B2-202). A customer can have multiple vehicles and mobile numbers.

## Four components, ONE backend + ONE PostgreSQL DB
1. Employee Android app (7 cleaners): search → customer → HISTORY / TAKE TODAY'S PHOTO, offline queue, wa.me share.
2. Admin Android app (separate app, multiple admin accounts, roles): customers, payments, reminders, reports, settings.
3. Customer website: history lookup by mobile/vehicle with OTP or secure link; WhatsApp contact.
4. Backend + Postgres + object storage for photos.

## Top 5 objectives
1. Every cleaning recorded with photo + server timestamp.
2. Every payment tracked against the right customer/flat.
3. Outstanding payments managed via daily WhatsApp reminder workflow.
4. Photos auto-deleted after 30 days (configurable).
5. Cleaning, payment, employee records kept **permanently**.

## Fixed configuration
Reminders 10:00 AM IST daily; photo cleanup 2:00 AM IST daily; retention 30 days; WhatsApp via `wa.me` with manual confirmation (no Meta API); 100 reminder templates (EN/HI/MR); PostgreSQL; INR.

## Hard rules
- No Meta WhatsApp Cloud API, no UI automation, no anti-ban tricks. wa.me cannot silently send; the human presses Send. Opening WhatsApp ≠ delivered.
- Never hardcode passwords or secrets; hash passwords server-side.
- Never delete financial records; corrections are reversals with audit logs.
- Don't re-ask requirements already in the master prompt; make a configurable assumption and state it.

## Phases (build in order, test each)
1 Architecture+DB → 2 Backend → 3 Employee app → 4 Payments → 5 Reminders → 6 Admin app → 7 Customer website → 8 Photo retention → 9 Testing+deployment.

## Related skills
carwash-database-conventions, carwash-payments-ledger, carwash-whatsapp-reminders, carwash-photo-retention, carwash-security-privacy, carwash-deployment-accounts, carwash-skills-maintenance.
Update `docs/PROGRESS.md` (see maintenance skill) after each phase.
