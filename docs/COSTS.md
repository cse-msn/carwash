# Estimated monthly operating cost (ESTIMATE – verify current provider prices before purchase)

Assumptions: 400 vehicles, ~26 cleanings/month each, 2 photos each at ~400 KB after compression + thumbnail → ≈ 8–9 GB in storage at steady state (30-day window), ~20k photo uploads/month.

| Item | Choice | Approx. monthly |
|---|---|---|
| API + Postgres | One small VPS (2 vCPU / 4 GB) running Docker | ₹450–900 |
| Photo storage | Cloudflare R2 (first 10 GB free; ≈ $0.015/GB after; no egress fee) | ₹0–50 |
| Website | Cloudflare Pages (free, commercial use allowed) — or Vercel Pro $20 if you prefer Vercel | ₹0 (or ≈ ₹1,700) |
| Domain | .in / .com | ₹70–100 (≈ ₹800–1,200/yr) |
| DNS/CDN/SSL | Cloudflare free | ₹0 |
| Backups | Nightly pg_dump to R2 (small) | ₹0–20 |
| Customer OTP SMS | Indian SMS gateway, ≈ ₹0.2–0.5/SMS, needs DLT registration; say 300 OTPs | ₹100–150 |
| WhatsApp | wa.me, no API cost | ₹0 |
| Google Play (one-time $25) — optional, APKs can be side-loaded | — | one-time |
| **Total** | | **≈ ₹650–1,200 / month** (≈ ₹2,400–3,000 if Vercel Pro) |

Without the OTP/SMS channel the cost is lower; see DECISIONS D-5.
