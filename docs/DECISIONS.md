# Decisions & assumptions

| ID | Date | Decision / assumption | Reason | Needs Mohit? |
|---|---|---|---|---|
| D-1 | 2026-12-20 | Backend on an always-on VPS (Docker), not serverless | 10:00 and 02:00 jobs + queue need a persistent process | Confirm budget |
| D-2 | 2026-12-20 | Photos in Cloudflare R2 with signed URLs | Cheap, no egress fees | Needs R2 enabled on the Cloudflare account |
| D-3 | 2026-12-20 | Native Kotlin for both Android apps | Offline/camera/background reliability on low-end phones | — |
| D-4 | 2026-12-20 | Customer website on Cloudflare Pages (CONFIRMED) | Vercel Hobby plan is restricted to non-commercial use; Vercel Pro costs $20/mo. Vercel remains possible if Mohit prefers | **Choose** |
| D-5 | 2026-12-20 | Customer website verification = SMS OTP (provider e.g. MSG91; requires DLT registration). Fallback: signed expiring link that an admin shares via wa.me | Website cannot send WhatsApp automatically; spec says no Meta API | **Choose / provide DLT-registered sender later** |
| D-6 | 2026-12-20 | Payment reversal = positive adjustment row linked to the payment; a payment can be reversed once | Keeps ledger append-only | — |
| D-7 | 2026-12-20 | Complimentary allowance is per month per subscription (`complimentary_allowance`); using one posts a store_transaction with amount 0 | Spec: configurable per customer | Confirm monthly (not cumulative) reset |
| D-8 | 2026-12-20 | One active subscription per customer; monthly billing posted on the 1st (IST) for the full negotiated price, no proration | Simplest; proration can be added | Confirm |
| D-9 | 2026-12-20 | One reminder per customer per day while balance > 0 (configurable `default_frequency`); a customer is not re-reminded the same day after SKIP | Daily per spec; avoids spamming | Confirm you want every day vs. e.g. every 3 days |
| D-10 | 2026-12-20 | Service types: DAILY_CLEANING for society visits; store service codes REGULAR/DEEP in `store_service_types` | Extensible | — |
| D-11 | 2026-12-20 | Mobile numbers stored as 10 digits; wa.me adds 91 | Indian customers only | — |
| D-12 | 2026-12-20 | Reminder claim lock expires after 10 minutes | Prevents a stuck admin blocking a customer | — |
| D-14 | 2026-12-20 | Backend uses Express 5 + TypeScript (run via tsx) instead of NestJS | Smaller, faster to test; same capabilities for this scale | — |
| D-15 | 2026-12-20 | **Mohit decided:** customer website verification code = last 4 digits of the customer's mobile number (no SMS cost). Risk: anyone who knows a customer's mobile can view their history/photos. Planned mitigations: strict rate limit + lockout, optionally also require vehicle number | Mohit's call; revisit before go-live | Revisit |
| D-16 | 2026-12-20 | **Mohit decided:** Cloudflare Pages for website; test backend on free tier (Render + Neon); production on VPS later | Cost | — |
| D-17 | 2026-12-20 | Billing assumptions D-7…D-9 confirmed by Mohit | — | — |
| D-13 | 2026-12-20 | Missed cleaning = active-subscription vehicle with no DAILY_CLEANING on a Mon–Sat day (public holidays not modelled yet) | Needed for reports | Provide holiday list if wanted |

## Still needed from Mohit (does not block Phase 2)
Business name for templates; business WhatsApp number; domain name; the 7 employee names/mobiles; first Super Admin mobile; the customer Excel sample (use dummy rows in chat — real customer data should go through the app's import, not this chat).

| D-18 | 2026-12-20 | A subscription is billed the FULL monthly price for the month it starts in (no proration); billing job runs on/after the 1st (IST), idempotent per subscription+month | D-17 said "no proration" but not the start month | Mohit: confirm, or say "first bill next month" |
| D-19 | 2026-12-20 | Overpayment is allowed and shows as a negative outstanding (credit) | Avoids rejecting advance payments | Tell me if it should be blocked |
| D-20 | 2026-12-20 | Store services: complimentary used automatically while allowance remains in the IST calendar month; admin can force "charge" and override price per sale | Matches "monthly reset" (D-17) | |
| D-21 | 2026-12-20 | Employee app is native Kotlin, record+photos saved on phone first, uploaded by WorkManager with idempotency keys | Offline-first requirement | Needs a real-phone test |
| D-22 | 2026-12-20 | Reminder text and template are chosen at CLAIM time using the current balance; a customer who paid since the queue was built is auto-skipped ("balance cleared") | Never nag someone who has just paid | |
| D-23 | 2026-12-20 | An admin holds one open claim at a time; claims expire after 15 minutes so a closed app does not block the queue | Avoids stuck reminders | |
| D-24 | 2026-12-20 | Customers without a preferences row are treated as opted-in, English | Customers created by import/seed have no row | Opt-out is always respected when set |
| D-25 | 2026-12-20 | `paused_until` is the last paused day (inclusive) | | |
| D-26 | 2026-12-20 | Templates are never deleted, only deactivated; at least one EN template must stay active (fallback language) | Audit history keeps template ids | |
| D-27 | 2026-12-20 | Admin and employee share ONE Android app; the login screen chooses Employee or Admin, and the server (separate login endpoints, token audiences, permissions) decides what each can do | Mohit asked for it (replaces the original "separate admin app") | Trade-off: admin screens ship inside employees' APK; they cannot use them without an admin login |
| D-28 | 2026-12-20 | Out of scope by owner decision: template editor screen, CSV/Excel import, xlsx export and export buttons | Mohit: "not interested" | Customers are added one by one in the app; reopen if the need changes |
| D-29 | 2026-12-20 | Customer website is a static HTML/JS site (no framework/build) for Cloudflare Pages | Smaller attack surface, nothing to build; deviates from the earlier Next.js idea | Token kept in sessionStorage, rendered with textContent only (no innerHTML) |
| D-30 | 2026-12-20 | Business name "Pune Car Wash", WhatsApp 918669068878 (stored in app_settings/reminder_settings, not hardcoded). Customers see their photos on the site | Owner answers | |
| D-31 | 2026-12-20 | Website login = mobile + last 4 digits (D-15). WEAK: anyone who knows a customer's mobile can derive the code. Mitigations built: 5 failures/15 min locks that mobile 30 min, per-IP rate limit, identical error for unknown mobile vs wrong code, 30-min customer token, no full mobile/address/employee name exposed. Recommended: set PUBLIC_REQUIRE_VEHICLE=true (also requires vehicle number; and REQUIRE_VEHICLE in website/config.js) | Decide before go-live | |
| D-32 | 2026-12-20 | Photo cleanup: per-photo FAILED status with retry each run; missing object = success; advisory lock prevents concurrent runs; service records are never deleted. Hold permission key is `storage` | | Bucket lifecycle rule on R2 recommended as a backup at deploy time |
