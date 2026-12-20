import type pg from 'pg';
import { audit } from './audit.js';
import { pool, tx, type Db } from './db.js';
import { badRequest, conflict, notFound } from './util/errors.js';

export const IST = 'Asia/Kolkata';

/** First day of the IST month containing [now], as YYYY-MM-DD. */
export function istMonthStart(now: Date = new Date()): string {
  const s = new Intl.DateTimeFormat('en-CA', { timeZone: IST, year: 'numeric', month: '2-digit', day: '2-digit' }).format(now); // YYYY-MM-DD
  return s.slice(0, 8) + '01';
}
export const istToday = (now: Date = new Date()) =>
  new Intl.DateTimeFormat('en-CA', { timeZone: IST, year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);

/** Money amounts travel as strings with max 2 decimals; never floats. */
export function moneyString(v: unknown): string {
  const s = typeof v === 'number' ? String(v) : typeof v === 'string' ? v.trim() : '';
  if (!/^\d{1,7}(\.\d{1,2})?$/.test(s)) throw badRequest('Invalid amount (max 2 decimals)');
  return Number(s).toFixed(2);
}

/** Serialises concurrent money changes for one customer (payments, adjustments, store sales). */
export async function lockCustomer(c: pg.PoolClient, customerId: number) {
  const { rows } = await c.query(`SELECT customer_id, status FROM customers WHERE customer_id=$1 FOR UPDATE`, [customerId]);
  if (!rows[0]) throw notFound('Customer not found');
  return rows[0] as { customer_id: number; status: string };
}

export async function outstanding(db: Db, customerId: number): Promise<string> {
  const { rows } = await db.query(`SELECT outstanding FROM customer_balances WHERE customer_id=$1`, [customerId]);
  return rows[0]?.outstanding ?? '0.00';
}

// ---------------------------------------------------------------- monthly billing
/**
 * Bills every ACTIVE subscription once for the month containing [monthStart]. Idempotent: the unique index
 * billing_monthly_uq makes re-runs (or two servers running at once) insert nothing twice.
 * Assumption D-18: a subscription is billed the FULL price for the month in which it starts (no proration).
 */
export async function runMonthlyBilling(monthStart: string, adminId: number | null = null) {
  if (!/^\d{4}-\d{2}-01$/.test(monthStart)) throw badRequest('month must be the first day of a month');
  const run = await pool.query(`INSERT INTO job_runs(job_name,details) VALUES ('MONTHLY_BILLING',$1) RETURNING run_id`, [JSON.stringify({ monthStart })]);
  try {
    const res = await pool.query(
      `INSERT INTO billing_entries(customer_id, subscription_id, entry_type, billing_period_start, billing_period_end, description, amount, created_by_admin)
       SELECT s.customer_id, s.subscription_id, 'MONTHLY_PACKAGE', $1::date, ($1::date + INTERVAL '1 month - 1 day')::date,
              p.package_name || ' package ' || to_char($1::date, 'Mon YYYY'), s.negotiated_price, $2
         FROM customer_subscriptions s
         JOIN packages p USING (package_id)
         JOIN customers c ON c.customer_id = s.customer_id
        WHERE s.status = 'ACTIVE' AND c.status = 'ACTIVE'
          AND s.start_date <= ($1::date + INTERVAL '1 month - 1 day')::date
          AND (s.end_date IS NULL OR s.end_date >= $1::date)
       ON CONFLICT (subscription_id, billing_period_start) WHERE entry_type = 'MONTHLY_PACKAGE' DO NOTHING
       RETURNING billing_id`, [monthStart, adminId]);
    await pool.query(`UPDATE job_runs SET finished_at=now(), status='OK', processed_count=$2 WHERE run_id=$1`, [run.rows[0].run_id, res.rowCount]);
    return { monthStart, created: res.rowCount ?? 0 };
  } catch (e) {
    await pool.query(`UPDATE job_runs SET finished_at=now(), status='FAILED', failed_count=1, details = details || $2::jsonb WHERE run_id=$1`,
      [run.rows[0].run_id, JSON.stringify({ error: String((e as Error).message).slice(0, 300) })]);
    throw e;
  }
}

// ---------------------------------------------------------------- payments
export const PAYMENT_MODES = ['CASH', 'UPI', 'BANK_TRANSFER', 'OTHER'] as const;

export async function recordPayment(adminId: number, b: { customerId: number; amount: string; paymentDate: string; mode: string; reference?: string; notes?: string }) {
  if (b.paymentDate > istToday()) throw badRequest('Payment date cannot be in the future');
  return tx(async (c) => {
    const cust = await lockCustomer(c, b.customerId);
    if (cust.status !== 'ACTIVE') throw conflict('Customer is inactive', 'CUSTOMER_INACTIVE');
    const previous = await outstanding(c, b.customerId);
    const { rows } = await c.query(
      `INSERT INTO payments(customer_id,amount,payment_date,payment_mode,transaction_reference,recorded_by,notes) VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING payment_id`,
      [b.customerId, b.amount, b.paymentDate, b.mode, b.reference ?? null, adminId, b.notes ?? null]);
    const now = await outstanding(c, b.customerId);
    await audit(c, adminId, 'CREATE', 'payment', rows[0].payment_id, null, { ...b, previousOutstanding: previous, outstanding: now });
    return { paymentId: rows[0].payment_id as number, previousOutstanding: previous, outstanding: now };
  });
}

/** Reversal never edits the payment: it appends an adjustment that adds the amount back to what is owed. */
export async function reversePayment(adminId: number, paymentId: number, reason: string) {
  return tx(async (c) => {
    const p = (await c.query(`SELECT payment_id, customer_id, amount FROM payments WHERE payment_id=$1`, [paymentId])).rows[0];
    if (!p) throw notFound('Payment not found');
    await lockCustomer(c, p.customer_id);
    const done = await c.query(`SELECT 1 FROM payment_adjustments WHERE reverses_payment_id=$1`, [paymentId]);
    if (done.rowCount) throw conflict('Payment already reversed', 'ALREADY_REVERSED');
    const previous = await outstanding(c, p.customer_id);
    const { rows } = await c.query(
      `INSERT INTO payment_adjustments(customer_id,reverses_payment_id,amount,reason,created_by) VALUES ($1,$2,$3,$4,$5) RETURNING adjustment_id`,
      [p.customer_id, paymentId, p.amount, reason, adminId]);
    const now = await outstanding(c, p.customer_id);
    await audit(c, adminId, 'REVERSE', 'payment', paymentId, { amount: p.amount }, { adjustmentId: rows[0].adjustment_id, reason, previousOutstanding: previous, outstanding: now });
    return { adjustmentId: rows[0].adjustment_id as number, previousOutstanding: previous, outstanding: now };
  });
}

/** Manual signed adjustment: amount > 0 increases what is owed, amount < 0 reduces it (discount / write-off). */
export async function addAdjustment(adminId: number, customerId: number, amount: string, reason: string) {
  if (Number(amount) === 0) throw badRequest('Adjustment cannot be zero');
  return tx(async (c) => {
    await lockCustomer(c, customerId);
    const previous = await outstanding(c, customerId);
    const { rows } = await c.query(`INSERT INTO payment_adjustments(customer_id,amount,reason,created_by) VALUES ($1,$2,$3,$4) RETURNING adjustment_id`, [customerId, amount, reason, adminId]);
    const now = await outstanding(c, customerId);
    await audit(c, adminId, 'ADJUST', 'customer', customerId, null, { amount, reason, previousOutstanding: previous, outstanding: now });
    return { adjustmentId: rows[0].adjustment_id as number, previousOutstanding: previous, outstanding: now };
  });
}

// ---------------------------------------------------------------- store services + complimentary allowance
/**
 * Records a store service. mode AUTO uses a complimentary service if the customer still has one left this IST month
 * (allowance resets monthly, D-17); otherwise the catalogue price is charged as an ADDITIONAL_SERVICE billing entry.
 * `priceOverride` lets an admin charge a different price for this one sale.
 */
export async function recordStoreService(adminId: number, b: { customerId: number; vehicleId: number; serviceTypeCode: string; complimentary: 'AUTO' | 'NO'; priceOverride?: string }) {
  return tx(async (c) => {
    await lockCustomer(c, b.customerId);
    const veh = await c.query(`SELECT 1 FROM vehicles WHERE vehicle_id=$1 AND customer_id=$2`, [b.vehicleId, b.customerId]);
    if (!veh.rowCount) throw badRequest('Vehicle does not belong to this customer');
    const svc = (await c.query(`SELECT display_name, price FROM store_service_types WHERE service_type_code=$1 AND status='ACTIVE'`, [b.serviceTypeCode])).rows[0];
    if (!svc) throw badRequest('Unknown or inactive store service');
    const sub = (await c.query(`SELECT complimentary_allowance FROM customer_subscriptions WHERE customer_id=$1 AND status='ACTIVE'`, [b.customerId])).rows[0];
    const allowance: number = sub?.complimentary_allowance ?? 0;
    const used = (await c.query(
      `SELECT count(*)::int n FROM store_transactions
        WHERE customer_id=$1 AND complimentary_service_used
          AND date_trunc('month', transaction_date AT TIME ZONE '${IST}') = date_trunc('month', now() AT TIME ZONE '${IST}')`, [b.customerId])).rows[0].n as number;
    const useFree = b.complimentary === 'AUTO' && used < allowance;
    const amount = useFree ? '0.00' : (b.priceOverride ?? svc.price);
    const tx1 = await c.query(
      `INSERT INTO store_transactions(customer_id,vehicle_id,service_type_code,actual_amount,complimentary_service_used,recorded_by_admin) VALUES ($1,$2,$3,$4,$5,$6) RETURNING transaction_id`,
      [b.customerId, b.vehicleId, b.serviceTypeCode, amount, useFree, adminId]);
    if (!useFree && Number(amount) > 0) {
      await c.query(
        `INSERT INTO billing_entries(customer_id,subscription_id,entry_type,description,amount,store_transaction_id,created_by_admin)
         VALUES ($1,(SELECT subscription_id FROM customer_subscriptions WHERE customer_id=$1 AND status='ACTIVE'),'ADDITIONAL_SERVICE',$2,$3,$4,$5)`,
        [b.customerId, `Store service: ${svc.display_name}`, amount, tx1.rows[0].transaction_id, adminId]);
    }
    const usedAfter = used + (useFree ? 1 : 0);
    await audit(c, adminId, 'CREATE', 'store_transaction', tx1.rows[0].transaction_id, null, { ...b, amount, complimentaryUsed: useFree });
    return {
      transactionId: tx1.rows[0].transaction_id as number, complimentaryUsed: useFree, amountCharged: amount,
      complimentaryUsedThisMonth: usedAfter, complimentaryRemaining: Math.max(0, allowance - usedAfter),
      outstanding: await outstanding(c, b.customerId),
    };
  });
}
