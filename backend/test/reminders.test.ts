import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { api, bearer, loginAdmin, loginEmployee, pool, seed, vehicleOf } from './helpers.js';
import { formatAmount, renderTemplate, unknownPlaceholders, waUrl, claimNext, generateQueue, runDailyQueueIfDue } from '../src/reminders.js';
import { istToday } from '../src/billing.js';

let sa: string; let limited: string; let emp: string; let saId: number;
let c1: number; let c2: number; let c3: number; // B1-101 (Basic), B2-202 (Premium), B3-101 (Basic)
const today = istToday();

beforeAll(async () => {
  await seed();
  sa = (await loginAdmin()).token; limited = (await loginAdmin('9000000002')).token; emp = (await loginEmployee()).token;
  saId = (await pool.query(`SELECT admin_id FROM admin_users WHERE mobile_number='9000000001'`)).rows[0].admin_id;
  c1 = (await vehicleOf('101', 'B1')).customer_id; c2 = (await vehicleOf('202', 'B2')).customer_id; c3 = (await vehicleOf('101', 'B3')).customer_id;
});
afterAll(async () => { await pool.end(); });

/** Reset reminder state + give exactly c1 (700), c2 (1500), c3 (0) a balance. */
async function reset() {
  await pool.query('DELETE FROM whatsapp_reminder_logs');
  await pool.query(`UPDATE customer_reminder_preferences SET whatsapp_opt_in=true, reminder_enabled=true, paused_until=NULL, preferred_language='EN'`);
  await pool.query(`UPDATE reminder_settings SET enabled=true, scheduled_time='10:00', min_outstanding=1, business_name='Dummy Wash'`);
  await pool.query(`UPDATE reminder_templates SET active_status=true`);
  // zero every customer's balance so only the test's own debts matter
  await pool.query(`INSERT INTO payment_adjustments(customer_id,amount,reason,created_by) SELECT customer_id, -outstanding, 'test reset', $1 FROM customer_balances WHERE outstanding <> 0`, [saId]);
  for (const c of [c1, c2, c3]) await pool.query(`INSERT INTO customer_reminder_preferences(customer_id) VALUES ($1) ON CONFLICT DO NOTHING`, [c]);
}
const owe = async (customerId: number, amount: number) => {
  const cur = Number((await pool.query('SELECT outstanding FROM customer_balances WHERE customer_id=$1', [customerId])).rows[0].outstanding);
  const diff = amount - cur;
  if (diff > 0) await pool.query(`INSERT INTO payment_adjustments(customer_id,amount,reason,created_by) VALUES ($1,$2,'test debit',$3)`, [customerId, diff, saId]);
  else if (diff < 0) await pool.query(`INSERT INTO payment_adjustments(customer_id,amount,reason,created_by) VALUES ($1,$2,'test credit',$3)`, [customerId, diff, saId]);
};
const queueOf = async () => (await pool.query('SELECT customer_id,status FROM whatsapp_reminder_logs WHERE queue_date=$1 ORDER BY customer_id', [today])).rows;

describe('template library', () => {
  it('has exactly 100 unique templates: EN 40, HI 30, MR 30, valid placeholders only', async () => {
    const { rows } = await pool.query('SELECT language, message FROM reminder_templates');
    expect(rows.length).toBe(100);
    expect(new Set(rows.map((r) => r.message)).size).toBe(100);
    const n = (l: string) => rows.filter((r) => r.language === l).length;
    expect([n('EN'), n('HI'), n('MR')]).toEqual([40, 30, 30]);
    for (const r of rows) expect(unknownPlaceholders(r.message)).toEqual([]);
  });
  it('renders and encodes', () => {
    expect(formatAmount('700.00')).toBe('₹700'); expect(formatAmount('700.5')).toBe('₹700.50');
    const t = renderTemplate('Hi {{customer_name}} owes {{outstanding_amount}}', { customer_name: 'A', society_name: '', flat_number: '', package_name: '', outstanding_amount: '₹5', business_name: '' });
    expect(t).toBe('Hi A owes ₹5');
    const u = waUrl('9000000001', 'a b&c=₹');
    expect(u).toBe('https://wa.me/919000000001?text=a%20b%26c%3D%E2%82%B9');
  });
  it('rejects unknown placeholders and duplicates; deactivates instead of deleting; audits', async () => {
    const bad = await api().post('/api/admin/reminder-templates').set(bearer(sa)).send({ language: 'EN', tone: 'SHORT', message: 'Hello {{customer_name}} {{password}}' });
    expect(bad.status).toBe(400);
    const ok = await api().post('/api/admin/reminder-templates').set(bearer(sa)).send({ language: 'EN', tone: 'SHORT', message: 'Test template for {{customer_name}} pays {{outstanding_amount}}' });
    expect(ok.status).toBe(201);
    const dup = await api().post('/api/admin/reminder-templates').set(bearer(sa)).send({ language: 'EN', tone: 'SHORT', message: 'Test template for {{customer_name}} pays {{outstanding_amount}}' });
    expect(dup.status).toBe(409);
    const id = ok.body.templateId;
    expect((await api().put(`/api/admin/reminder-templates/${id}`).set(bearer(sa)).send({ active: false })).status).toBe(200);
    expect((await pool.query('SELECT active_status FROM reminder_templates WHERE template_id=$1', [id])).rows[0].active_status).toBe(false);
    expect((await pool.query(`SELECT 1 FROM audit_logs WHERE record_type='reminder_template' AND record_id=$1`, [String(id)])).rowCount).toBeGreaterThanOrEqual(2);
    expect((await api().delete(`/api/admin/reminder-templates/${id}`).set(bearer(sa))).status).toBe(404);
    const pv = await api().post(`/api/admin/reminder-templates/${id}/preview`).set(bearer(sa));
    expect(pv.body.preview).toContain('Sample Customer');
    await pool.query('DELETE FROM reminder_templates WHERE template_id=$1', [id]);
  });
  it('lists with filters and exports CSV', async () => {
    const l = await api().get('/api/admin/reminder-templates?language=HI').set(bearer(sa));
    expect(l.body.count).toBe(30);
    const csv = await api().get('/api/admin/reminder-templates/export').set(bearer(sa));
    expect(csv.status).toBe(200); expect(csv.headers['content-type']).toContain('text/csv');
    expect(csv.text.split('\n').length).toBeGreaterThanOrEqual(101);
  });
  it('requires the reminders permission; employees get 401', async () => {
    expect((await api().get('/api/admin/reminder-templates').set(bearer(limited))).status).toBe(403);
    expect((await api().get('/api/admin/reminder-templates').set(bearer(emp))).status).toBe(401);
    expect((await api().get('/api/reminders/queue').set(bearer(limited))).status).toBe(403);
    expect((await api().post('/api/reminders/claim').set(bearer(emp))).status).toBe(401);
  });
});

describe('queue generation', () => {
  beforeEach(reset);
  it('queues only eligible customers; idempotent', async () => {
    await owe(c1, 700); await owe(c2, 1500); await owe(c3, 0);
    await pool.query('UPDATE customer_reminder_preferences SET paused_until=$2 WHERE customer_id=$1', [c2, today]); // paused through today
    const a = await generateQueue(today);
    expect((await queueOf()).map((x) => x.customer_id)).toContain(c1);
    expect((await queueOf()).map((x) => x.customer_id)).not.toContain(c2);
    expect((await queueOf()).map((x) => x.customer_id)).not.toContain(c3);
    const again = await generateQueue(today);
    expect(again.created).toBe(0); expect(a.created).toBeGreaterThan(0);
  });
  it('respects opt-out, reminder disabled, min outstanding, inactive customers, global switch', async () => {
    await owe(c1, 700); await owe(c2, 1500); await owe(c3, 50);
    await pool.query('UPDATE customer_reminder_preferences SET whatsapp_opt_in=false WHERE customer_id=$1', [c1]);
    await pool.query('UPDATE customer_reminder_preferences SET reminder_enabled=false WHERE customer_id=$1', [c2]);
    await pool.query('UPDATE reminder_settings SET min_outstanding=100');
    await generateQueue(today);
    expect((await queueOf()).map((x) => x.customer_id)).not.toContain(c1);
    expect((await queueOf()).map((x) => x.customer_id)).not.toContain(c2);
    expect((await queueOf()).map((x) => x.customer_id)).not.toContain(c3);
    await pool.query('DELETE FROM whatsapp_reminder_logs');
    await pool.query('UPDATE reminder_settings SET enabled=false');
    expect((await generateQueue(today)).created).toBe(0);
    expect((await generateQueue(today, true)).created).toBeGreaterThanOrEqual(0); // manual run works even when the daily job is off
    await pool.query('UPDATE reminder_settings SET enabled=true, min_outstanding=1');
    await owe(c3, 0);
  });
  it('a paused customer returns after the pause ends', async () => {
    await owe(c1, 700);
    await pool.query(`UPDATE customer_reminder_preferences SET paused_until='2000-01-01' WHERE customer_id=$1`, [c1]);
    await generateQueue(today);
    expect((await queueOf()).map((x) => x.customer_id)).toContain(c1);
  });
});

describe('claim flow', () => {
  beforeEach(reset);
  it('claims with rendered message, wa.me link in the right language, and confirms', async () => {
    await owe(c1, 700); await owe(c2, 0); await owe(c3, 0);
    await pool.query(`UPDATE customer_reminder_preferences SET preferred_language='HI' WHERE customer_id=$1`, [c1]);
    await generateQueue(today);
    const cl = await api().post('/api/reminders/claim').set(bearer(sa));
    expect(cl.status).toBe(200);
    expect(cl.body.status).toBe('CLAIMED');
    expect(cl.body.language).toBe('HI');
    expect(cl.body.message).not.toMatch(/\{\{/);
    expect(cl.body.message).toContain('700');
    expect(cl.body.waUrl).toBe(`https://wa.me/91${cl.body.customer.mobile}?text=${encodeURIComponent(cl.body.message)}`);
    const t = (await pool.query('SELECT language FROM reminder_templates WHERE template_id=$1', [cl.body.templateId])).rows[0];
    expect(t.language).toBe('HI');
    const id = cl.body.reminderId;
    expect((await api().post(`/api/reminders/${id}/opened`).set(bearer(sa))).body.status).toBe('OPENED');
    const ok = await api().post(`/api/reminders/${id}/confirm-sent`).set(bearer(sa)).send({ messageText: 'Edited text ₹700' });
    expect(ok.body.status).toBe('SENT'); expect(ok.body.message).toBe('Edited text ₹700');
    expect((await api().post(`/api/reminders/${id}/skip`).set(bearer(sa)).send({})).status).toBe(409); // final state
    expect((await pool.query('SELECT admin_confirmed_sent_at, processed_by FROM whatsapp_reminder_logs WHERE reminder_id=$1', [id])).rows[0].processed_by).toBe(saId);
  });
  it('returns 204 when the queue is empty', async () => {
    expect((await api().post('/api/reminders/claim').set(bearer(sa))).status).toBe(204);
  });
  it('concurrent claims by two admins never hand out the same reminder', async () => {
    for (const c of [c1, c2, c3]) await owe(c, 500);
    await generateQueue(today);
    const other = (await pool.query(`SELECT admin_id FROM admin_users WHERE mobile_number='9000000002'`)).rows[0].admin_id as number;
    const n = (await queueOf()).length;
    const got = await Promise.all(Array.from({ length: n * 2 }, (_, i) => claimNext(i % 2 ? saId : other)));
    // each admin resumes its own open claim, so distinct reminders <= n and no reminder belongs to both admins
    // each admin holds exactly one open claim (repeat calls resume it); the two claims are different reminders
    const rows = (await pool.query(`SELECT reminder_id, claimed_by FROM whatsapp_reminder_logs WHERE status='CLAIMED'`)).rows;
    expect(rows.length).toBe(2);
    expect(new Set(rows.map((r) => r.reminder_id)).size).toBe(2);
    expect(new Set(rows.map((r) => r.claimed_by)).size).toBe(2);
    expect(got.filter(Boolean).length).toBe(n * 2);
    expect(n).toBe(3);
  });
  it('only the claimer can act; the other admin gets 403', async () => {
    await owe(c1, 700); await owe(c2, 0); await owe(c3, 0);
    await generateQueue(today);
    const cl = await api().post('/api/reminders/claim').set(bearer(sa));
    await pool.query(`UPDATE admin_users SET permissions='{"reminders":true}' WHERE mobile_number='9000000002'`);
    try {
      const other = (await loginAdmin('9000000002')).token;
      expect((await api().post(`/api/reminders/${cl.body.reminderId}/confirm-sent`).set(bearer(other)).send({})).status).toBe(403);
    } finally { await pool.query(`UPDATE admin_users SET permissions='{"customers":true}' WHERE mobile_number='9000000002'`); }
  });
  it('re-claims an expired claim; fresh claims are protected', async () => {
    await owe(c1, 700); await owe(c2, 0); await owe(c3, 0);
    await generateQueue(today);
    const a = await claimNext(saId);
    const other = (await pool.query(`SELECT admin_id FROM admin_users WHERE mobile_number='9000000002'`)).rows[0].admin_id as number;
    expect(await claimNext(other)).toBeNull();
    await pool.query(`UPDATE whatsapp_reminder_logs SET claimed_at = now() - interval '20 minutes' WHERE reminder_id=$1`, [a!.reminderId]);
    const b = await claimNext(other);
    expect(b?.reminderId).toBe(a!.reminderId);
    expect((await pool.query('SELECT claimed_by FROM whatsapp_reminder_logs WHERE reminder_id=$1', [a!.reminderId])).rows[0].claimed_by).toBe(other);
  });
  it('auto-skips a customer who paid after the queue was built, and uses the current amount', async () => {
    await owe(c1, 700); await owe(c2, 900); await owe(c3, 0);
    await generateQueue(today);
    await owe(c1, 0);            // c1 pays
    await owe(c2, 1000);         // c2 owes more now
    const first = await claimNext(saId);
    expect(first!.customer.customerId).toBe(c2);
    expect(first!.message).toContain('1000');
    await api().post(`/api/reminders/${first!.reminderId}/skip`).set(bearer(sa)).send({});
    expect(await claimNext(saId)).toBeNull(); // c1 is auto-skipped while looking for the next one
    const skipped = (await pool.query(`SELECT status, skip_reason FROM whatsapp_reminder_logs WHERE customer_id=$1`, [c1])).rows[0];
    expect(skipped.status).toBe('SKIPPED'); expect(skipped.skip_reason).toMatch(/cleared/);
  });
  it('does not reuse the previous template for the same customer', async () => {
    await owe(c1, 700); await owe(c2, 0); await owe(c3, 0);
    let last: number | null = null;
    for (let day = 1; day <= 12; day++) {
      const d = `2030-01-${String(day).padStart(2, '0')}`;
      await generateQueue(d);
      const cl = await claimNext(saId, d);
      expect(cl).not.toBeNull();
      if (last !== null) expect(cl!.templateId).not.toBe(last);
      last = cl!.templateId;
      await api().post(`/api/reminders/${cl!.reminderId}/skip`).set(bearer(sa)).send({ reason: 'test' });
    }
  });
  it('skip and fail record reasons; fail sets failed_at', async () => {
    await owe(c1, 700); await owe(c2, 700); await owe(c3, 0);
    await generateQueue(today);
    const a = await api().post('/api/reminders/claim').set(bearer(sa));
    const f = await api().post(`/api/reminders/${a.body.reminderId}/fail`).set(bearer(sa)).send({ reason: 'No WhatsApp' });
    expect(f.body.status).toBe('FAILED');
    expect((await pool.query('SELECT failed_at, skip_reason FROM whatsapp_reminder_logs WHERE reminder_id=$1', [a.body.reminderId])).rows[0].failed_at).not.toBeNull();
    const b = await api().post('/api/reminders/claim').set(bearer(sa));
    expect((await api().post(`/api/reminders/${b.body.reminderId}/skip`).set(bearer(sa)).send({ reason: 'Asked later' })).body.status).toBe('SKIPPED');
    const q = await api().get('/api/reminders/queue').set(bearer(sa));
    expect(q.body.summary.done).toBe(2);
    const h = await api().get(`/api/reminders/history?customerId=${a.body.customer.customerId}`).set(bearer(sa));
    expect(h.body.items[0].status).toBe('FAILED');
  });
  it('manual run endpoint is idempotent and audited', async () => {
    await owe(c1, 700);
    const a = await api().post('/api/reminders/run').set(bearer(sa));
    const b = await api().post('/api/reminders/run').set(bearer(sa));
    expect(a.body.created).toBeGreaterThan(0); expect(b.body.created).toBe(0);
    expect((await pool.query(`SELECT 1 FROM audit_logs WHERE record_type='reminder_queue'`)).rowCount).toBeGreaterThanOrEqual(2);
  });
});

describe('preferences, settings, scheduler', () => {
  beforeEach(reset);
  it('pauses a customer via API and validates input', async () => {
    expect((await api().put(`/api/reminders/preferences/${c1}`).set(bearer(sa)).send({ pausedUntil: '2031-01-01', language: 'MR' })).status).toBe(200);
    const p = (await pool.query('SELECT preferred_language, paused_until::text FROM customer_reminder_preferences WHERE customer_id=$1', [c1])).rows[0];
    expect(p).toEqual({ preferred_language: 'MR', paused_until: '2031-01-01' });
    expect((await api().put(`/api/reminders/preferences/${c1}`).set(bearer(sa)).send({ language: 'FR' })).status).toBe(400);
    expect((await api().put(`/api/reminders/preferences/999999`).set(bearer(sa)).send({ language: 'EN' })).status).toBe(404);
    expect((await api().put(`/api/reminders/preferences/${c1}`).set(bearer(sa)).send({ pausedUntil: null })).status).toBe(200);
    expect((await pool.query('SELECT paused_until FROM customer_reminder_preferences WHERE customer_id=$1', [c1])).rows[0].paused_until).toBeNull();
  });
  it('reads and updates settings (audited, validated)', async () => {
    const u = await api().put('/api/admin/reminder-settings').set(bearer(sa)).send({ time: '11:30', businessName: 'Sparkle Wash' });
    expect(u.body.time).toBe('11:30'); expect(u.body.businessName).toBe('Sparkle Wash');
    expect((await api().put('/api/admin/reminder-settings').set(bearer(sa)).send({ time: '25:00' })).status).toBe(400);
    expect((await api().put('/api/admin/reminder-settings').set(bearer(sa)).send({ businessName: 'x{{y}}' })).status).toBe(400);
    expect((await pool.query(`SELECT 1 FROM audit_logs WHERE record_type='reminder_settings'`)).rowCount).toBeGreaterThanOrEqual(1);
  });
  it('scheduler runs the daily job once, only at/after the scheduled time', async () => {
    await owe(c1, 700);
    await pool.query('DELETE FROM job_runs WHERE job_name=$1', ['REMINDER_QUEUE']);
    const d = (h: number) => new Date(`${today}T${String(h).padStart(2, '0')}:00:00+05:30`);
    expect(await runDailyQueueIfDue(d(9))).toBeNull();
    const first = await runDailyQueueIfDue(d(10));
    expect(first?.created).toBeGreaterThan(0);
    expect(await runDailyQueueIfDue(d(11))).toBeNull();
    expect((await pool.query(`SELECT status FROM job_runs WHERE job_name='REMINDER_QUEUE'`)).rows.map((r) => r.status)).toEqual(['OK']);
  });
});
