import { Router } from 'express';
import type { NextFunction, Request, Response } from 'express';
import { rateLimit } from 'express-rate-limit';
import { z } from 'zod';
import { config } from '../config.js';
import { pool } from '../db.js';
import { sha256 } from '../auth/passwords.js';
import { signCustomer, verifyCustomer } from '../auth/tokens.js';
import type { Storage } from '../storage/index.js';
import { loadHistory } from './history.js';
import { HttpError, notFound, parse, unauthorized, wrap } from '../util/errors.js';
import { normalizeMobile, normalizeReg } from '../util/normalize.js';

declare module 'express-serve-static-core' {
  interface Request { customerId?: number }
}

const MAX_FAILS = 5, WINDOW_MIN = 15, LOCK_MIN = 30;
const verifySchema = z.object({ mobile: z.string().min(10).max(20), code: z.string().min(1).max(10), vehicle: z.string().max(20).optional() });
const GENERIC = () => new HttpError(401, 'INVALID_DETAILS', 'The details you entered did not match. Please check and try again.');

function customerAuth(req: Request, _res: Response, next: NextFunction) {
  try {
    const h = req.headers.authorization;
    if (!h?.startsWith('Bearer ')) throw unauthorized();
    req.customerId = verifyCustomer(h.slice(7));
    next();
  } catch (e) { next(e); }
}

async function isLocked(key: string) {
  const { rows } = await pool.query(`SELECT 1 FROM public_login_attempts WHERE attempt_key=$1 AND locked_until > now()`, [key]);
  return !!rows[0];
}
async function recordFail(key: string) {
  await pool.query(
    `INSERT INTO public_login_attempts(attempt_key, fail_count) VALUES ($1, 1)
     ON CONFLICT (attempt_key) DO UPDATE SET
       fail_count = CASE WHEN public_login_attempts.window_start < now() - ($2 || ' minutes')::interval THEN 1 ELSE public_login_attempts.fail_count + 1 END,
       window_start = CASE WHEN public_login_attempts.window_start < now() - ($2 || ' minutes')::interval THEN now() ELSE public_login_attempts.window_start END,
       locked_until = CASE WHEN (CASE WHEN public_login_attempts.window_start < now() - ($2 || ' minutes')::interval THEN 1 ELSE public_login_attempts.fail_count + 1 END) >= $3
                           THEN now() + ($4 || ' minutes')::interval ELSE public_login_attempts.locked_until END`,
    [key, String(WINDOW_MIN), MAX_FAILS, String(LOCK_MIN)]);
}

export function publicRoutes(storage: Storage, opts: { ipLimit?: number } = {}) {
  const r = Router();
  const ipLimiter = rateLimit({ windowMs: 15 * 60_000, limit: opts.ipLimit ?? 30, standardHeaders: true, legacyHeaders: false,
    message: { error: { code: 'RATE_LIMITED', message: 'Too many attempts. Try again later.' } } });

  r.get('/business', wrap(async (_req, res) => {
    const [n, w] = await Promise.all([
      pool.query(`SELECT business_name FROM reminder_settings WHERE setting_id=1`),
      pool.query(`SELECT value FROM app_settings WHERE key='business_whatsapp'`),
    ]);
    res.json({ name: n.rows[0]?.business_name ?? 'Pune Car Wash', whatsapp: w.rows[0]?.value ?? null });
  }));

  r.post('/verify', ipLimiter, wrap(async (req, res) => {
    const b = parse(verifySchema, req.body);
    const mobile = normalizeMobile(b.mobile);
    const key = sha256(mobile ?? 'invalid:' + b.mobile);
    if (await isLocked(key)) throw new HttpError(429, 'LOCKED', 'Too many wrong attempts. Please try again after some time, or contact us on WhatsApp.');
    let customerId: number | null = null;
    if (mobile) {
      const { rows } = await pool.query(`SELECT customer_id FROM customers WHERE mobile_number=$1 AND status='ACTIVE'`, [mobile]);
      const c = rows[0];
      let ok = !!c && b.code.trim() === mobile.slice(-4);
      if (ok && config.publicRequireVehicle) {
        const reg = b.vehicle ? normalizeReg(b.vehicle) : '';
        const v = reg ? await pool.query(`SELECT 1 FROM vehicles WHERE customer_id=$1 AND registration_number=$2`, [c.customer_id, reg]) : { rows: [] };
        ok = !!v.rows[0];
      }
      if (ok) customerId = c.customer_id;
    }
    if (customerId === null) { await recordFail(key); throw GENERIC(); }
    await pool.query(`DELETE FROM public_login_attempts WHERE attempt_key=$1`, [key]);
    res.json({ accessToken: signCustomer(customerId), expiresInSec: config.customerTokenTtlSec });
  }));

  r.use(customerAuth);

  r.get('/me', wrap(async (req, res) => {
    const { rows } = await pool.query(
      `SELECT c.customer_name, s.society_name, c.building_number, c.flat_number, b.outstanding, b.last_payment_date,
              p.package_name, sub.negotiated_price
         FROM customers c
         LEFT JOIN societies s USING (society_id)
         JOIN customer_balances b USING (customer_id)
         LEFT JOIN customer_subscriptions sub ON sub.customer_id=c.customer_id AND sub.status='ACTIVE'
         LEFT JOIN packages p ON p.package_id=sub.package_id
        WHERE c.customer_id=$1 AND c.status='ACTIVE'`, [req.customerId]);
    const c = rows[0];
    if (!c) throw unauthorized('Account not available');
    const v = await pool.query(`SELECT vehicle_id, registration_number, make, model FROM vehicles WHERE customer_id=$1 AND status='ACTIVE' ORDER BY vehicle_id`, [req.customerId]);
    res.json({
      name: c.customer_name, society: c.society_name, building: c.building_number, flat: c.flat_number,
      outstanding: c.outstanding, lastPaymentDate: c.last_payment_date,
      package: c.package_name ? { name: c.package_name, monthlyPrice: c.negotiated_price } : null,
      vehicles: v.rows.map((x) => ({ id: Number(x.vehicle_id), registration: x.registration_number, make: x.make, model: x.model })),
    });
  }));

  r.get('/vehicles/:id/history', wrap(async (req, res) => {
    const id = Number(req.params.id);
    if (!Number.isSafeInteger(id) || id <= 0) throw notFound('Vehicle not found');
    const own = await pool.query(`SELECT 1 FROM vehicles WHERE vehicle_id=$1 AND customer_id=$2`, [id, req.customerId]);
    if (!own.rows[0]) throw notFound('Vehicle not found'); // same answer for "not yours" and "does not exist"
    const limit = Math.min(Math.max(Number(req.query.limit) || 20, 1), 50);
    const h = await loadHistory(storage, id, req.query.cursor ? String(req.query.cursor) : undefined, limit);
    res.json({ nextCursor: h.nextCursor, items: h.items.map(({ employeeName: _e, ...rest }) => rest) });
  }));

  r.get('/ledger', wrap(async (req, res) => {
    const [pay, bill] = await Promise.all([
      pool.query(`SELECT payment_id, amount, payment_date, payment_mode FROM payments WHERE customer_id=$1 ORDER BY payment_date DESC, payment_id DESC LIMIT 24`, [req.customerId]),
      pool.query(`SELECT billing_id, description, amount, billing_period_start, entry_type FROM billing_entries WHERE customer_id=$1 ORDER BY created_at DESC, billing_id DESC LIMIT 24`, [req.customerId]),
    ]);
    res.json({
      payments: pay.rows.map((p) => ({ id: Number(p.payment_id), amount: p.amount, date: p.payment_date, mode: p.payment_mode })),
      charges: bill.rows.map((b) => ({ id: Number(b.billing_id), description: b.description, amount: b.amount, periodStart: b.billing_period_start, type: b.entry_type })),
    });
  }));
  return r;
}
