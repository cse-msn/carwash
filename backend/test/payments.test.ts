import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { api, bearer, loginAdmin, loginEmployee, pool, seed, vehicleOf } from './helpers.js';
import { csvCell, toCsv } from '../src/util/csv.js';
import { istMonthStart } from '../src/billing.js';
import { runDueJobs } from '../src/jobs.js';

let sa: string;       // super admin token
let limited: string;  // admin with only the "customers" permission
let emp: string;
let basic: { vehicle_id: number; customer_id: number };   // B1-101: Basic, allowance 1
let premium: { vehicle_id: number; customer_id: number }; // B2-202: Premium, allowance 4
const today = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date());

beforeAll(async () => {
  await seed();
  sa = (await loginAdmin()).token;
  limited = (await loginAdmin('9000000002')).token;
  emp = (await loginEmployee()).token;
  basic = await vehicleOf('101', 'B1');
  premium = await vehicleOf('202', 'B2');
});
afterAll(async () => { await pool.end(); });

const pay = (t: string, body: object) => api().post('/api/payments').set(bearer(t)).send(body);
const owed = async (id: number) => (await pool.query('SELECT outstanding FROM customer_balances WHERE customer_id=$1', [id])).rows[0].outstanding as string;

describe('monthly billing', () => {
  it('bills every active subscription once; re-running creates nothing', async () => {
    const a = await api().post('/api/admin/billing/run').set(bearer(sa)).send({ month: '2026-12' });
    expect(a.status).toBe(200);
    const eligible = (await pool.query(`SELECT count(*)::int n FROM customer_subscriptions s JOIN customers c USING(customer_id) WHERE s.status='ACTIVE' AND c.status='ACTIVE' AND s.start_date <= '2026-12-31' AND (s.end_date IS NULL OR s.end_date >= '2026-12-01')`)).rows[0].n;
    expect(a.body.created).toBe(eligible);
    expect(eligible).toBeGreaterThanOrEqual(12);
    const b = await api().post('/api/admin/billing/run').set(bearer(sa)).send({ month: '2026-12' });
    expect(b.body.created).toBe(0);
    expect(await owed(basic.customer_id)).toBe('1200.00');   // negotiated price, not hard-coded
    expect(await owed(premium.customer_id)).toBe('1500.00');
  });
  it('does not bill ended subscriptions, future subscriptions or inactive customers', async () => {
    const mk = async (mobile: string, status: string, start: string, custStatus = 'ACTIVE') => {
      const c = await pool.query(`INSERT INTO customers(customer_name,mobile_number,status) VALUES ($1,$2,$3) RETURNING customer_id`, ['Dummy Edge ' + mobile, mobile, custStatus]);
      await pool.query(`INSERT INTO customer_subscriptions(customer_id,package_id,negotiated_price,start_date,status,end_date) VALUES ($1,(SELECT package_id FROM packages WHERE package_name='Basic'),999,$2,$3,$4)`,
        [c.rows[0].customer_id, start, status, status === 'ENDED' ? '2026-11-30' : null]);
      return c.rows[0].customer_id as number;
    };
    const ids = [await mk('9000099001', 'ENDED', '2026-01-01'), await mk('9000099002', 'ACTIVE', '2027-03-01'), await mk('9000099003', 'ACTIVE', '2026-12-01', 'INACTIVE')];
    const r = await api().post('/api/admin/billing/run').set(bearer(sa)).send({ month: '2026-12' });
    expect(r.body.created).toBe(0);
    for (const id of ids) expect(Number(await owed(id))).toBe(0);
  });
  it('needs the payments permission; rejects bad month', async () => {
    expect((await api().post('/api/admin/billing/run').set(bearer(limited)).send({})).status).toBe(403);
    expect((await api().post('/api/admin/billing/run').set(bearer(emp)).send({})).status).toBe(401);
    expect((await api().post('/api/admin/billing/run').set(bearer(sa)).send({ month: '2026-13x' })).status).toBe(400);
  });
});

describe('payments', () => {
  let p1: number;
  it('partial payment reduces the outstanding balance', async () => {
    const r = await pay(sa, { customerId: basic.customer_id, amount: '500', mode: 'UPI', reference: 'UPI123' });
    expect(r.status).toBe(201);
    expect(r.body).toMatchObject({ previousOutstanding: '1200.00', outstanding: '700.00' });
    p1 = r.body.paymentId;
    const r2 = await pay(sa, { customerId: basic.customer_id, amount: 200.5, mode: 'CASH', paymentDate: '2026-12-01' }); // back-dated
    expect(r2.body.outstanding).toBe('499.50');
  });
  it('rejects bad input', async () => {
    for (const amount of [0, -5, '12.345', 'abc', 1e9, '']) expect((await pay(sa, { customerId: basic.customer_id, amount, mode: 'CASH' })).status, String(amount)).toBe(400);
    expect((await pay(sa, { customerId: basic.customer_id, amount: 10, mode: 'BITCOIN' })).status).toBe(400);
    expect((await pay(sa, { customerId: basic.customer_id, amount: 10, mode: 'CASH', paymentDate: '2999-01-01' })).status).toBe(400);
    expect((await pay(sa, { customerId: 999999, amount: 10, mode: 'CASH' })).status).toBe(404);
  });
  it('is permission-protected', async () => {
    expect((await pay(limited, { customerId: basic.customer_id, amount: 10, mode: 'CASH' })).status).toBe(403);
    expect((await pay(emp, { customerId: basic.customer_id, amount: 10, mode: 'CASH' })).status).toBe(401);
    expect((await api().post('/api/payments').send({})).status).toBe(401);
  });
  it('concurrent payments are all applied exactly once and serialised', async () => {
    const before = Number(await owed(premium.customer_id));
    const rs = await Promise.all(Array.from({ length: 5 }, () => pay(sa, { customerId: premium.customer_id, amount: 100, mode: 'CASH' })));
    expect(rs.every((r) => r.status === 201)).toBe(true);
    expect(Number(await owed(premium.customer_id))).toBe(before - 500);
    expect(new Set(rs.map((r) => r.body.previousOutstanding)).size).toBe(5); // each saw a different balance => properly locked
  });
  it('the ledger is append-only at the database level', async () => {
    await expect(pool.query('UPDATE payments SET amount=1 WHERE payment_id=$1', [p1])).rejects.toThrow();
    await expect(pool.query('DELETE FROM payments WHERE payment_id=$1', [p1])).rejects.toThrow();
  });
  it('ledger shows running balance that ends at the outstanding amount', async () => {
    const r = await api().get(`/api/payments/customer/${basic.customer_id}`).set(bearer(sa));
    expect(r.status).toBe(200);
    expect(r.body.entries.map((e: any) => e.kind)).toEqual(['BILLING', 'PAYMENT', 'PAYMENT']);
    expect(r.body.entries.at(-1).balance).toBe(r.body.outstanding);
    expect(r.body.outstanding).toBe('499.50');
    expect((await api().get(`/api/payments/customer/${basic.customer_id}`).set(bearer(limited))).status).toBe(403);
  });
  it('payment creates an audit log row', async () => {
    const a = await pool.query(`SELECT 1 FROM audit_logs WHERE record_type='payment' AND record_id=$1 AND action='CREATE'`, [String(p1)]);
    expect(a.rowCount).toBe(1);
  });
});

describe('reversals and adjustments', () => {
  it('reversal adds the amount back, once, with audit log; the payment row stays', async () => {
    const p = await pay(sa, { customerId: basic.customer_id, amount: 99.5, mode: 'CASH' });
    expect(p.body.outstanding).toBe('400.00');
    const r = await api().post(`/api/payments/${p.body.paymentId}/reverse`).set(bearer(sa)).send({ reason: 'Entered by mistake' });
    expect(r.status).toBe(201);
    expect(r.body).toMatchObject({ previousOutstanding: '400.00', outstanding: '499.50' });
    expect((await api().post(`/api/payments/${p.body.paymentId}/reverse`).set(bearer(sa)).send({ reason: 'again again' })).status).toBe(409);
    expect((await pool.query('SELECT 1 FROM payments WHERE payment_id=$1', [p.body.paymentId])).rowCount).toBe(1);
    expect((await pool.query(`SELECT 1 FROM audit_logs WHERE action='REVERSE' AND record_id=$1`, [String(p.body.paymentId)])).rowCount).toBe(1);
  });
  it('reversal needs permission, a reason and an existing payment', async () => {
    expect((await api().post('/api/payments/1/reverse').set(bearer(limited)).send({ reason: 'xxxxx' })).status).toBe(403);
    expect((await api().post('/api/payments/1/reverse').set(bearer(sa)).send({})).status).toBe(400);
    expect((await api().post('/api/payments/999999/reverse').set(bearer(sa)).send({ reason: 'does not exist' })).status).toBe(404);
  });
  it('manual adjustment: discount reduces, charge increases, zero/no reason rejected', async () => {
    const adj = (b: object, t = sa) => api().post('/api/admin/adjustments').set(bearer(t)).send(b);
    const d = await adj({ customerId: basic.customer_id, amount: -49.5, reason: 'Goodwill discount' });
    expect(d.status).toBe(201);
    expect(d.body.outstanding).toBe('450.00');
    expect((await adj({ customerId: basic.customer_id, amount: 50, reason: 'Late fee' })).body.outstanding).toBe('500.00');
    expect((await adj({ customerId: basic.customer_id, amount: 0, reason: 'nothing' })).status).toBe(400);
    expect((await adj({ customerId: basic.customer_id, amount: 10, reason: '' })).status).toBe(400);
    expect((await adj({ customerId: basic.customer_id, amount: 10, reason: 'sneaky' }, limited)).status).toBe(403);
  });
});

describe('store services and complimentary allowance', () => {
  const sale = (b: object, t = sa) => api().post('/api/admin/store-transactions').set(bearer(t)).send(b);
  it('Basic customer: 1 complimentary then charged at the catalogue price', async () => {
    const before = Number(await owed(basic.customer_id));
    const a = await sale({ customerId: basic.customer_id, vehicleId: basic.vehicle_id, serviceTypeCode: 'REGULAR' });
    expect(a.body).toMatchObject({ complimentaryUsed: true, amountCharged: '0.00', complimentaryRemaining: 0 });
    const b = await sale({ customerId: basic.customer_id, vehicleId: basic.vehicle_id, serviceTypeCode: 'REGULAR' });
    expect(b.body).toMatchObject({ complimentaryUsed: false, amountCharged: '300.00' });
    const c = await sale({ customerId: basic.customer_id, vehicleId: basic.vehicle_id, serviceTypeCode: 'DEEP' });
    expect(c.body.amountCharged).toBe('400.00');
    expect(Number(await owed(basic.customer_id))).toBe(before + 700);
  });
  it('Premium customer: exactly 4 complimentary even when 6 requests race', async () => {
    const before = Number(await owed(premium.customer_id));
    const rs = await Promise.all(Array.from({ length: 6 }, () => sale({ customerId: premium.customer_id, vehicleId: premium.vehicle_id, serviceTypeCode: 'REGULAR' })));
    expect(rs.every((r) => r.status === 201)).toBe(true);
    expect(rs.filter((r) => r.body.complimentaryUsed).length).toBe(4);
    expect(Number(await owed(premium.customer_id))).toBe(before + 600);
  });
  it('complimentary NO charges even with allowance left; price override works; bad input rejected', async () => {
    const other = await vehicleOf('202', 'B1'); // Premium too
    const r = await sale({ customerId: other.customer_id, vehicleId: other.vehicle_id, serviceTypeCode: 'DEEP', complimentary: 'NO', priceOverride: '350' });
    expect(r.body).toMatchObject({ complimentaryUsed: false, amountCharged: '350.00', complimentaryRemaining: 4 });
    expect((await sale({ customerId: basic.customer_id, vehicleId: other.vehicle_id, serviceTypeCode: 'REGULAR' })).status).toBe(400); // not their vehicle
    expect((await sale({ customerId: basic.customer_id, vehicleId: basic.vehicle_id, serviceTypeCode: 'NOPE' })).status).toBe(400);
    expect((await sale({ customerId: basic.customer_id, vehicleId: basic.vehicle_id, serviceTypeCode: 'REGULAR' }, limited)).status).toBe(403);
  });
  it('allowance counts per IST month: last month usage does not count', async () => {
    const v = await vehicleOf('101', 'B3'); // Basic, allowance 1
    await pool.query(`INSERT INTO store_transactions(customer_id,vehicle_id,service_type_code,actual_amount,complimentary_service_used,transaction_date) VALUES ($1,$2,'REGULAR',0,true, now() - interval '40 days')`, [v.customer_id, v.vehicle_id]);
    const r = await sale({ customerId: v.customer_id, vehicleId: v.vehicle_id, serviceTypeCode: 'REGULAR' });
    expect(r.body.complimentaryUsed).toBe(true);
  });
});

describe('dashboard, outstanding list and exports', () => {
  it('outstanding list is filtered, sorted and permission-protected', async () => {
    const r = await api().get('/api/payments/outstanding?building=B1&status=DUE').set(bearer(sa));
    expect(r.status).toBe(200);
    expect(r.body.rows.length).toBeGreaterThan(0);
    expect(r.body.rows.every((x: any) => x.building === 'B1' && Number(x.outstanding) > 0)).toBe(true);
    const vals = r.body.rows.map((x: any) => Number(x.outstanding));
    expect(vals).toEqual([...vals].sort((a, b) => b - a));
    expect((await api().get('/api/payments/outstanding').set(bearer(limited))).status).toBe(403);
    expect((await api().get('/api/payments/outstanding?status=HACK').set(bearer(sa))).status).toBe(400);
  });
  it('dashboard numbers agree with the ledger', async () => {
    const d = await api().get('/api/admin/dashboard').set(bearer(sa));
    expect(d.status).toBe(200);
    const sum = (await pool.query(`SELECT SUM(outstanding) s, count(*)::int n FROM customer_balances cb JOIN customers c USING(customer_id) WHERE c.status='ACTIVE' AND outstanding>0`)).rows[0];
    expect(d.body.totalOutstanding).toBe(sum.s);
    expect(d.body.customersWithDues).toBe(sum.n);
    expect(typeof d.body.cleaningsToday).toBe('number');
    expect((await api().get('/api/admin/dashboard').set(bearer(limited))).status).toBe(403);
  });
  it('CSV export works and neutralises spreadsheet formulas', async () => {
    const c = await pool.query(`INSERT INTO customers(customer_name,mobile_number) VALUES ($1,'9000099010') RETURNING customer_id`, ['=HYPERLINK("http://evil","x")']);
    await pay(sa, { customerId: c.rows[0].customer_id, amount: 10, mode: 'CASH' });
    const r = await api().get(`/api/admin/export/payments?from=${today()}&to=${today()}`).set(bearer(sa));
    expect(r.status).toBe(200);
    expect(r.headers['content-type']).toMatch(/text\/csv/);
    expect(r.text).toContain('Payment ID,Date,Customer');
    expect(r.text).toContain(`"'=HYPERLINK(""http://evil"",""x"")"`);
    expect(r.text).not.toMatch(/(^|,)=HYPERLINK/m);
    expect((await api().get('/api/admin/export/payments').set(bearer(limited))).status).toBe(403);
    expect((await api().get('/api/admin/export/outstanding?status=ALL').set(bearer(sa))).text).toContain('Outstanding');
  });
  it('csv helpers', () => {
    expect(csvCell('=1+1')).toBe("'=1+1");
    expect(csvCell('+91')).toBe("'+91");
    expect(csvCell('@x')).toBe("'@x");
    expect(csvCell('-cmd')).toBe("'-cmd");
    expect(csvCell('-500.00')).toBe('-500.00');
    expect(csvCell('a,b')).toBe('"a,b"');
    expect(csvCell('say "hi"')).toBe('"say ""hi"""');
    expect(csvCell(null)).toBe('');
    expect(toCsv(['a'], [['1']])).toBe('\uFEFFa\r\n1\r\n');
  });
});

describe('scheduler', () => {
  it('IST month start is computed in IST, not UTC', () => {
    expect(istMonthStart(new Date('2026-12-31T20:00:00Z'))).toBe('2027-01-01'); // already Jan 1 in IST
    expect(istMonthStart(new Date('2026-12-20T10:00:00Z'))).toBe('2026-12-01');
  });
  it('monthly billing job runs once per month and is idempotent', async () => {
    const when = new Date('2027-01-05T05:00:00Z');
    expect(await runDueJobs(when)).toContain('MONTHLY_BILLING');
    expect(await runDueJobs(when)).toEqual([]);
    const n = await pool.query(`SELECT count(*)::int n FROM billing_entries WHERE entry_type='MONTHLY_PACKAGE' AND billing_period_start='2027-01-01'`);
    expect(n.rows[0].n).toBeGreaterThanOrEqual(12);
    const j = await pool.query(`SELECT status, processed_count FROM job_runs WHERE job_name='MONTHLY_BILLING' AND details->>'monthStart'='2027-01-01'`);
    expect(j.rows[0]).toMatchObject({ status: 'OK', processed_count: n.rows[0].n });
  });
});
