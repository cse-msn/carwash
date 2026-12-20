# API specification v1 (design – not yet implemented)

Base: `https://api.<domain>`; JSON; all times ISO-8601 UTC (apps display IST); money as strings `"1200.00"`.
Auth: `Authorization: Bearer <access token>`. Roles: `EMPLOYEE`, `ADMIN` (with permission keys), `CUSTOMER` (website session).
Errors: `{ "error": { "code": "VALIDATION_FAILED", "message": "...", "details": [...] } }`. Rate limits on login/OTP/search.

## Auth
| Method & path | Role | Notes |
|---|---|---|
| POST /api/auth/employee/login | public | `{mobile, password}` → `{accessToken, refreshToken, employee:{id,name}}` |
| POST /api/auth/admin/login | public | same, plus `role`, `permissions` |
| POST /api/auth/refresh | any | `{refreshToken}` → new pair (rotating) |
| POST /api/auth/logout | any | revokes session |
| POST /api/customer-auth/otp/request | public | `{mobile}` → always `202` (no enumeration) |
| POST /api/customer-auth/otp/verify | public | `{mobile, code}` → customer session token (30 min) |

## Employee
| GET /api/customers/search?q=202&limit=25 | EMPLOYEE/ADMIN | Matches society, building, flat, mobile (substring), name, vehicle reg. Response item: `{customerId,name,society,building,flat,vehicles:[{vehicleId,reg}],maskedMobile:"98****3210"}` |
| GET /api/customers/:id | EMPLOYEE/ADMIN | Employee view omits financial data |
| GET /api/vehicles/:id/history?cursor= | EMPLOYEE/ADMIN/CUSTOMER(own) | `[{serviceId,timestamp,employeeName,reg,serviceType,photos:[{photoId,status:"ACTIVE"/"DELETED",url?,thumbUrl?}]}]` newest first, cursor-paginated |
| POST /api/services | EMPLOYEE | `{idempotencyKey, vehicleId, serviceType, clientCapturedAt, gps?}` → `201` new or `200` existing |
| POST /api/services/:id/photos | EMPLOYEE | multipart `file`, header `Idempotency-Key`; ≤ 3 MB after client compression, jpeg only |

## Admin – customers, packages
| POST /api/admin/customers · PUT /api/admin/customers/:id | ADMIN | customer + vehicles + subscription (negotiatedPrice, complimentaryAllowance) + reminder prefs; audited |
| GET /api/admin/societies · POST · PUT | ADMIN | |
| GET/PUT /api/admin/packages, /api/admin/store-services | ADMIN(settings) | prices configurable |
| POST /api/admin/import/customers?dryRun=true | ADMIN | multipart CSV/XLSX → `{batchId, summary, rows:[{row,status,errors,duplicateOf}]}`; `POST /api/admin/import/:batchId/commit`; `GET /api/admin/import/:batchId/errors.csv` |

## Payments
| POST /api/payments | ADMIN(payments) | `{customerId, amount, paymentDate, mode, reference?, notes?}` → payment + new outstanding; one DB transaction with customer row lock |
| GET /api/payments/customer/:id?from&to | ADMIN | ledger rows with running balance |
| POST /api/payments/:id/reverse | ADMIN(reverse_payment) | `{reason}` → adjustment row + audit |
| POST /api/admin/adjustments | ADMIN(reverse_payment) | `{customerId, amount, reason}` |
| GET /api/payments/outstanding?society&building&flat&status | ADMIN | dashboard rows `{flat, package, due, received, balance}` |
| GET /api/admin/export/payments?from&to&format=csv\|xlsx | ADMIN | |
| POST /api/admin/store-transactions | ADMIN | store service; complimentary use decrements allowance |

Example – record payment:
```
POST /api/payments  {"customerId":12,"amount":"1000.00","paymentDate":"2026-12-05","mode":"UPI","reference":"UPI123"}
201 {"paymentId":88,"previousOutstanding":"1700.00","outstanding":"700.00"}
```

## Reminders
| GET /api/reminders/queue?date= | ADMIN(reminders) | list + progress counts |
| POST /api/reminders/claim | ADMIN | atomically claims next QUEUED (or expired claim) → `{reminderId, customer, outstanding, language, message, waUrl}`; `204` if none |
| POST /api/reminders/:id/opened | ADMIN | records opened_at |
| POST /api/reminders/:id/confirm-sent | ADMIN | `{messageText?}` → SENT |
| POST /api/reminders/:id/skip | ADMIN | `{reason?}`; also `/fail` |
| POST /api/reminders/run | ADMIN | manual queue generation (idempotent) |
| GET /api/reminders/history?customerId&from&to | ADMIN | |
| GET/POST/PUT /api/admin/reminder-templates, POST …/:id/preview | ADMIN(reminders) | filter language/tone/active |
| GET/PUT /api/admin/reminder-settings | ADMIN | time, enabled, business name |

## Reporting & storage
| GET /api/admin/dashboard | ADMIN | today/week/month counts, outstanding, missed cleanings |
| GET /api/admin/reports?type=services\|employees\|societies\|missed\|store\|complimentary&from&to&… &format=json\|csv\|xlsx | ADMIN | |
| GET /api/admin/storage | ADMIN | totals, today, retained, deleted, pending/failed jobs, monthly estimate, last job_runs |
| POST /api/admin/photos/cleanup | ADMIN(storage) | runs the same idempotent job now |
| POST /api/admin/photos/:id/hold · DELETE …/hold | ADMIN(storage) | `{reason}` required; audited |

## Customer website
| GET /api/me/vehicles · GET /api/me/history?vehicleId | CUSTOMER | only the verified mobile's vehicles; deleted photos return `{status:"DELETED", message:"Photo unavailable – automatically deleted after 30 days."}` |

## Health
GET /healthz (db + storage ping).

### Customer website API (`/api/public`, Phase 7)
- `GET /business` (no auth) -> `{name, whatsapp}`
- `POST /verify {mobile, code, vehicle?}` -> `{accessToken, expiresInSec}`; 401 `INVALID_DETAILS` (same for unknown mobile/wrong code), 429 `LOCKED`/`RATE_LIMITED`. `vehicle` required only if `PUBLIC_REQUIRE_VEHICLE=true`.
- Customer token (audience `carwash-customer`, 30 min) works ONLY on the routes below: `GET /me`, `GET /vehicles/:id/history?cursor=` (own vehicles only; others 404), `GET /ledger`.

### Photo retention (Phase 8) - admin, permission key `storage` (SUPER_ADMIN always)
- `GET /api/admin/storage` -> counts (uploaded, today, retained, auto-deleted, failed, pending, on hold), bytes used, last-30-day bytes (monthly estimate), last run.
- `POST /api/admin/photos/cleanup` -> runs cleanup now `{deleted, failed, skipped}` (skipped=true if another run holds the lock).
- `POST /api/admin/photos/:id/hold {reason}` / `DELETE /api/admin/photos/:id/hold` (audited; deleted photos -> 409).
- Scheduler: once per IST day at/after 02:00; OK/PARTIAL counts as done, FAILED retries next tick; failed photos retried every run.
