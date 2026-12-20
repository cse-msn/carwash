---
name: carwash-security-privacy
description: Security, OWASP, auth, RBAC, customer privacy and import-handling rules for the car cleaning system. Use when writing auth, APIs, uploads, the customer website, CSV import, or handling customer data.
---

# Security & privacy

- OWASP-aligned: parameterized queries only, input validation (schema validation on every endpoint), output encoding, rate limiting (login, OTP, search), secure headers/CORS allowlist, no secrets in code or repo (env vars / platform secrets), dependency audit.
- Passwords: argon2id or bcrypt on the server; employee and admin accounts in separate tables, tokens carry role and are not interchangeable. Short-lived access tokens + refresh/session expiry; employees stay logged in until logout/expiry.
- RBAC: Super Admin full; other admins by configurable permissions; every sensitive admin action writes `audit_logs`.
- Customer website: never reveal data from just a mobile number or vehicle number. Require OTP (or signed expiring link) before showing history/photos; generic responses to avoid enumeration; rate limit.
- Customer verification code is the LAST 4 DIGITS of the mobile number (Mohit's decision D-15). This is weak: enforce strict rate limits/lockout and consider requiring the vehicle number too. Never expose data without it.
- Employee search returns masked mobiles.
- Employee idempotency keys and server-side timestamps; never trust client time.
- Uploads: validate type/size, strip EXIF except what is needed, random storage keys.
- Org policy: real customer lists/dumps must not be pasted into the chat or sent to external services — use dummy/test data for development; real data only enters via the app's import into the company's own database. Don't send PII to third-party services outside company control.
- Backups: scheduled PostgreSQL dumps, tested restore procedure documented.
