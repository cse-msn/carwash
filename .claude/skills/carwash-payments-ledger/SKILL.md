---
name: carwash-payments-ledger
description: Rules for billing, payments, adjustments, ledger and outstanding-balance calculation. Use when touching billing_entries, payments, payment_adjustments, the payment dashboard, or any balance calculation.
---

# Payments & ledger

## Ledger model
Append-only. Balance is **derived**, never a stored overwritten number:

Outstanding = opening balance + billing entries (monthly package + additional services) − complimentary services applied − payments received ± valid adjustments.

Example: previous ₹500 + package ₹1,200 = ₹1,700 payable; paid ₹1,000 → outstanding ₹700.

## Rules
- Every payment = permanent row (amount, date, mode Cash/UPI/Bank Transfer/Other, txn reference, notes, recorded_by).
- Support partial, multiple and historical (back-dated) payments.
- No UPDATE/DELETE of payments. Corrections = reversal/adjustment entry by authorized admin + `audit_logs` row (previous/new value).
- Wrap each financial operation in a DB transaction; use row locks per customer when recording to keep balances consistent.
- Opening outstanding balances come from import and are stored as a ledger entry.
- Monthly billing job generates billing_entries per active subscription using negotiated_price; idempotent per (subscription, period).
- Dashboard: total billed, received, outstanding, fully/partially/unpaid counts, overdue; filter by society/building/flat. Ledger supports date filters and CSV/Excel export.
- Currency display: Indian format (₹1,23,456).

## Tests required
Partial payments, overpayment, reversal, back-dated payment, zero-balance stops reminders, concurrent payments on same customer.

## Phase 4 implementation notes (done, tested)
- Code: `backend/src/billing.ts` (all money logic), `routes/payments.ts` (`/api/payments`, `/api/admin/{adjustments,store-transactions,billing/run,dashboard,export/*}`), `jobs.ts` (monthly billing scheduler), `util/csv.ts`.
- Every money write: one DB transaction, `SELECT ... FOR UPDATE` on the customer row (`lockCustomer`), audit log row, returns previous + new outstanding.
- Amounts are strings with max 2 decimals (`moneyString`); never floats. Outstanding always from the `customer_balances` view.
- Permissions: `payments`, `reverse_payment`, `dashboard` (SUPER_ADMIN bypasses). Employee token on admin routes returns 401 (cross-role), not 403.
- Monthly billing is idempotent via `billing_monthly_uq`; full price in the start month (D-18). Complimentary allowance counted per IST calendar month.
- CSV exports must go through `toCsv` (formula-injection guard). Excel (.xlsx) export is NOT built yet.
- Tests: `backend/test/payments.test.ts` (run from an UPPERCASE-drive shell, see database skill).
