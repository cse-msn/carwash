import { Router } from 'express';
import { z } from 'zod';
import { auth, requirePermission } from '../auth/middleware.js';
import { PAYMENT_MODES, addAdjustment, istToday, moneyString, recordPayment, recordStoreService, reversePayment, runMonthlyBilling, istMonthStart, IST } from '../billing.js';
import { pool } from '../db.js';
import { badRequest, notFound, parse, wrap } from '../util/errors.js';
import { toCsv } from '../util/csv.js';
import { numericId } from '../util/params.js';

const amount = z.union([z.number(), z.string()]).transform((v, ctx) => { try { return moneyString(v); } catch { ctx.addIssue({ code: 'custom', message: 'Invalid amount (max 2 decimals)' }); return ''; } });
const signedAmount = z.union([z.number(), z.string()]).transform((v, ctx) => {
  const s = String(v).trim();
  const neg = s.startsWith('-');
  try { return (neg ? '-' : '') + moneyString(neg ? s.slice(1) : s); } catch { ctx.addIssue({ code: 'custom', message: 'Invalid amount (max 2 decimals)' }); return ''; }
});
const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine((s) => !Number.isNaN(Date.parse(s)), 'Invalid date');
const text = (n: number) => z.string().trim().max(n);

const paymentSchema = z.object({
  customerId: z.number().int().positive(), amount, paymentDate: date.optional(),
  mode: z.enum(PAYMENT_MODES), reference: text(100).optional(), notes: text(300).optional(),
});

export function paymentRoutes() {
  const r = Router();
  r.use(auth('ADMIN'));
  numericId(r);

  r.post('/', requirePermission('payments'), wrap(async (req, res) => {
    const b = parse(paymentSchema, req.body);
    const out = await recordPayment(req.principal!.id, { ...b, paymentDate: b.paymentDate ?? istToday() });
    res.status(201).json(out);
  }));

  // Ledger with running balance (oldest first). Everything is derived from the append-only tables.
  r.get('/customer/:id', requirePermission('payments'), wrap(async (req, res) => {
    const id = Number(req.params.id);
    if (!(await pool.query('SELECT 1 FROM customers WHERE customer_id=$1', [id])).rowCount) throw notFound('Customer not found');
    const { rows } = await pool.query(
      `WITH ev AS (
         SELECT created_at, 'BILLING' AS kind, billing_id AS ref_id, description, amount AS delta, NULL::date AS on_date, NULL::text AS mode, NULL::text AS reference
           FROM billing_entries WHERE customer_id=$1
         UNION ALL SELECT created_at, 'PAYMENT', payment_id, COALESCE(notes,'Payment'), -amount, payment_date, payment_mode, transaction_reference
           FROM payments WHERE customer_id=$1
         UNION ALL SELECT created_at, 'ADJUSTMENT', adjustment_id, reason, amount, NULL, NULL, NULL
           FROM payment_adjustments WHERE customer_id=$1)
       SELECT *, SUM(delta) OVER (ORDER BY created_at, kind, ref_id) AS balance FROM ev ORDER BY created_at, kind, ref_id`, [id]);
    const bal = (await pool.query('SELECT * FROM customer_balances WHERE customer_id=$1', [id])).rows[0];
    res.json({
      outstanding: bal.outstanding, totalBilled: bal.total_billed, totalPaid: bal.total_paid, totalAdjustments: bal.total_adjustments,
      entries: rows.map((e) => ({ at: e.created_at, kind: e.kind, id: e.ref_id, description: e.description, amount: e.delta, date: e.on_date, mode: e.mode, reference: e.reference, balance: e.balance })),
    });
  }));

  r.post('/:id/reverse', requirePermission('reverse_payment'), wrap(async (req, res) => {
    const { reason } = parse(z.object({ reason: text(300).min(3) }), req.body);
    res.status(201).json(await reversePayment(req.principal!.id, Number(req.params.id), reason));
  }));

  // Dashboard: who owes what.
  r.get('/outstanding', requirePermission('payments'), wrap(async (req, res) => {
    res.json({ rows: await outstandingRows(req.query as Record<string, unknown>, 200) });
  }));

  return r;
}

async function outstandingRows(q: Record<string, unknown>, cap: number) {
  const f = parse(z.object({
    societyId: z.coerce.number().int().positive().optional(), building: text(20).optional(), flat: text(20).optional(),
    status: z.enum(['DUE', 'CLEAR', 'ALL']).default('DUE'),
    limit: z.coerce.number().int().min(1).max(cap).default(50), offset: z.coerce.number().int().min(0).default(0),
  }), q);
  const { rows } = await pool.query(
    `SELECT c.customer_id, c.customer_name, s.society_name, c.building_number, c.flat_number, p.package_name,
            cb.total_billed, cb.total_paid, cb.total_adjustments, cb.outstanding, cb.last_payment_date
       FROM customers c
       JOIN customer_balances cb USING (customer_id)
       LEFT JOIN societies s ON s.society_id = c.society_id
       LEFT JOIN customer_subscriptions sub ON sub.customer_id = c.customer_id AND sub.status = 'ACTIVE'
       LEFT JOIN packages p ON p.package_id = sub.package_id
      WHERE c.status = 'ACTIVE'
        AND ($1::bigint IS NULL OR c.society_id = $1) AND ($2::text IS NULL OR c.building_number = $2) AND ($3::text IS NULL OR c.flat_number = $3)
        AND ($4 = 'ALL' OR ($4 = 'DUE' AND cb.outstanding > 0) OR ($4 = 'CLEAR' AND cb.outstanding <= 0))
      ORDER BY cb.outstanding DESC, c.customer_id
      LIMIT $5 OFFSET $6`, [f.societyId ?? null, f.building ?? null, f.flat ?? null, f.status, f.limit, f.offset]);
  return rows.map((x) => ({
    customerId: x.customer_id, name: x.customer_name, society: x.society_name, building: x.building_number, flat: x.flat_number, package: x.package_name,
    totalBilled: x.total_billed, totalPaid: x.total_paid, totalAdjustments: x.total_adjustments, outstanding: x.outstanding, lastPaymentDate: x.last_payment_date,
  }));
}

/** Mounted under /api/admin (see app.ts). */
export function financeAdminRoutes() {
  const r = Router();
  r.use(auth('ADMIN'));
  numericId(r);

  r.post('/adjustments', requirePermission('reverse_payment'), wrap(async (req, res) => {
    const b = parse(z.object({ customerId: z.number().int().positive(), amount: signedAmount, reason: text(300).min(3) }), req.body);
    res.status(201).json(await addAdjustment(req.principal!.id, b.customerId, b.amount, b.reason));
  }));

  r.post('/store-transactions', requirePermission('payments'), wrap(async (req, res) => {
    const b = parse(z.object({
      customerId: z.number().int().positive(), vehicleId: z.number().int().positive(), serviceTypeCode: z.string().regex(/^[A-Z_]{2,30}$/),
      complimentary: z.enum(['AUTO', 'NO']).default('AUTO'), priceOverride: amount.optional(),
    }), req.body);
    res.status(201).json(await recordStoreService(req.principal!.id, b));
  }));

  r.post('/billing/run', requirePermission('payments'), wrap(async (req, res) => {
    const { month } = parse(z.object({ month: z.string().regex(/^\d{4}-\d{2}$/).optional() }), req.body ?? {});
    const out = await runMonthlyBilling(month ? `${month}-01` : istMonthStart(), req.principal!.id);
    res.json(out);
  }));

  r.get('/dashboard', requirePermission('dashboard'), wrap(async (_req, res) => {
    const d = (await pool.query(
      `SELECT
         (SELECT count(*)::int FROM service_records WHERE (service_timestamp AT TIME ZONE '${IST}')::date = (now() AT TIME ZONE '${IST}')::date) AS cleanings_today,
         (SELECT count(*)::int FROM service_records WHERE date_trunc('week', service_timestamp AT TIME ZONE '${IST}') = date_trunc('week', now() AT TIME ZONE '${IST}')) AS cleanings_week,
         (SELECT count(*)::int FROM service_records WHERE date_trunc('month', service_timestamp AT TIME ZONE '${IST}') = date_trunc('month', now() AT TIME ZONE '${IST}')) AS cleanings_month,
         (SELECT COALESCE(SUM(outstanding),0) FROM customer_balances cb JOIN customers c USING (customer_id) WHERE c.status='ACTIVE' AND cb.outstanding > 0) AS total_outstanding,
         (SELECT count(*)::int FROM customer_balances cb JOIN customers c USING (customer_id) WHERE c.status='ACTIVE' AND cb.outstanding > 0) AS customers_with_dues,
         (SELECT COALESCE(SUM(amount),0) FROM payments WHERE date_trunc('month', payment_date) = date_trunc('month', (now() AT TIME ZONE '${IST}')::date)) AS collected_this_month,
         (SELECT COALESCE(SUM(amount),0) FROM billing_entries WHERE created_at >= date_trunc('month', now() AT TIME ZONE '${IST}') AT TIME ZONE '${IST}') AS billed_this_month,
         (SELECT count(*)::int FROM customers WHERE status='ACTIVE') AS active_customers`)).rows[0];
    res.json({
      cleaningsToday: d.cleanings_today, cleaningsThisWeek: d.cleanings_week, cleaningsThisMonth: d.cleanings_month,
      totalOutstanding: d.total_outstanding, customersWithDues: d.customers_with_dues,
      collectedThisMonth: d.collected_this_month, billedThisMonth: d.billed_this_month, activeCustomers: d.active_customers,
    });
  }));

  r.get('/export/payments', requirePermission('payments'), wrap(async (req, res) => {
    const f = parse(z.object({ from: date.optional(), to: date.optional(), format: z.enum(['csv']).default('csv') }), req.query);
    const { rows } = await pool.query(
      `SELECT p.payment_id, p.payment_date, c.customer_name, s.society_name, c.building_number, c.flat_number, p.amount, p.payment_mode, p.transaction_reference, a.name AS recorded_by,
              (SELECT adjustment_id FROM payment_adjustments x WHERE x.reverses_payment_id = p.payment_id) IS NOT NULL AS reversed
         FROM payments p JOIN customers c USING (customer_id) LEFT JOIN societies s ON s.society_id=c.society_id JOIN admin_users a ON a.admin_id=p.recorded_by
        WHERE ($1::date IS NULL OR p.payment_date >= $1) AND ($2::date IS NULL OR p.payment_date <= $2)
        ORDER BY p.payment_date, p.payment_id LIMIT 50000`, [f.from ?? null, f.to ?? null]);
    sendCsv(res, 'payments.csv', toCsv(['Payment ID', 'Date', 'Customer', 'Society', 'Building', 'Flat', 'Amount', 'Mode', 'Reference', 'Recorded by', 'Reversed'],
      rows.map((x) => [x.payment_id, x.payment_date instanceof Date ? x.payment_date.toISOString().slice(0, 10) : x.payment_date, x.customer_name, x.society_name, x.building_number, x.flat_number, x.amount, x.payment_mode, x.transaction_reference, x.recorded_by, x.reversed ? 'YES' : 'NO'])));
  }));

  r.get('/export/outstanding', requirePermission('payments'), wrap(async (req, res) => {
    const rows = await outstandingRows({ ...(req.query as object), limit: '50000', offset: '0' }, 50000);
    sendCsv(res, 'outstanding.csv', toCsv(['Customer', 'Society', 'Building', 'Flat', 'Package', 'Total billed', 'Total paid', 'Adjustments', 'Outstanding', 'Last payment'],
      rows.map((x) => [x.name, x.society, x.building, x.flat, x.package, x.totalBilled, x.totalPaid, x.totalAdjustments, x.outstanding, x.lastPaymentDate instanceof Date ? x.lastPaymentDate.toISOString().slice(0, 10) : x.lastPaymentDate])));
  }));
  return r;
}

function sendCsv(res: import('express').Response, name: string, body: string) {
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="${name}"`);
  res.setHeader('Cache-Control', 'no-store');
  res.send(body);
}
