import { audit } from './audit.js';
import { IST, istToday } from './billing.js';
import { pool, tx } from './db.js';
import { badRequest, conflict, forbidden, notFound } from './util/errors.js';

export const PLACEHOLDERS = ['customer_name', 'society_name', 'flat_number', 'package_name', 'outstanding_amount', 'business_name'] as const;
const CLAIM_MINUTES = 15;

/** Returns the unknown placeholders used in a template text (empty array = valid). */
export function unknownPlaceholders(text: string): string[] {
  return [...text.matchAll(/\{\{\s*([^{}]*?)\s*\}\}/g)].map((m) => m[1]).filter((p) => !(PLACEHOLDERS as readonly string[]).includes(p));
}

export function formatAmount(v: string | number): string {
  const n = Number(v);
  return '₹' + (Number.isInteger(n) ? String(n) : n.toFixed(2));
}

export function renderTemplate(text: string, vars: Record<(typeof PLACEHOLDERS)[number], string>): string {
  return text.replace(/\{\{\s*([a-z_]+)\s*\}\}/g, (m, k) => (k in vars ? vars[k as keyof typeof vars] : m));
}

export const waUrl = (mobile10: string, text: string) => `https://wa.me/91${mobile10}?text=${encodeURIComponent(text)}`;

export async function getSettings() {
  const s = (await pool.query('SELECT enabled, to_char(scheduled_time,\'HH24:MI\') AS time, business_name, min_outstanding FROM reminder_settings WHERE setting_id=1')).rows[0];
  return { enabled: s.enabled as boolean, time: s.time as string, businessName: s.business_name as string, minOutstanding: s.min_outstanding as string };
}

/**
 * Creates today's queue. Idempotent (UNIQUE customer_id+queue_date). Eligible = ACTIVE customer, outstanding >= min,
 * WhatsApp opt-in, reminders enabled, not paused. Always uses the CURRENT balance from the ledger view.
 */
export async function generateQueue(date: string = istToday(), force = false) {
  const settings = await getSettings();
  if (!settings.enabled && !force) return { date, created: 0, skipped: 'DISABLED' as const };
  const res = await pool.query(
    `INSERT INTO whatsapp_reminder_logs(customer_id, queue_date, outstanding_amount, scheduled_at)
     SELECT c.customer_id, $1::date, cb.outstanding, now()
       FROM customers c
       JOIN customer_balances cb USING (customer_id)
       LEFT JOIN customer_reminder_preferences p USING (customer_id)
      WHERE c.status = 'ACTIVE' AND cb.outstanding >= $2 AND cb.outstanding > 0
        AND COALESCE(p.whatsapp_opt_in,true) AND COALESCE(p.reminder_enabled,true) AND (p.paused_until IS NULL OR p.paused_until < $1::date)
     ON CONFLICT (customer_id, queue_date) DO NOTHING
     RETURNING reminder_id`, [date, settings.minOutstanding]);
  return { date, created: res.rowCount ?? 0 };
}

/** Scheduler entry: once per IST day, at/after the configured time. */
export async function runDailyQueueIfDue(now: Date = new Date()) {
  const s = await getSettings();
  if (!s.enabled) return null;
  const hhmm = new Intl.DateTimeFormat('en-GB', { timeZone: IST, hour: '2-digit', minute: '2-digit', hour12: false }).format(now);
  if (hhmm < s.time) return null;
  const date = istToday(now);
  const done = await pool.query(`SELECT 1 FROM job_runs WHERE job_name='REMINDER_QUEUE' AND status='OK' AND details->>'date'=$1`, [date]);
  if (done.rowCount) return null;
  const run = await pool.query(`INSERT INTO job_runs(job_name,details) VALUES ('REMINDER_QUEUE',$1) RETURNING run_id`, [JSON.stringify({ date })]);
  try {
    const out = await generateQueue(date);
    await pool.query(`UPDATE job_runs SET finished_at=now(), status='OK', processed_count=$2 WHERE run_id=$1`, [run.rows[0].run_id, out.created]);
    return out;
  } catch (e) {
    await pool.query(`UPDATE job_runs SET finished_at=now(), status='FAILED', failed_count=1 WHERE run_id=$1`, [run.rows[0].run_id]);
    throw e;
  }
}

/** Random active template in the customer's language, avoiding the one used for them last time. */
async function pickTemplate(c: import('pg').PoolClient, customerId: number, language: string) {
  let { rows } = await c.query(
    `SELECT template_id, message FROM reminder_templates t
      WHERE active_status AND language=$1
        AND template_id IS DISTINCT FROM (SELECT template_id FROM whatsapp_reminder_logs WHERE customer_id=$2 AND template_id IS NOT NULL ORDER BY queue_date DESC, reminder_id DESC LIMIT 1)
      ORDER BY random() LIMIT 1`, [language, customerId]);
  if (!rows[0]) rows = (await c.query(`SELECT template_id, message FROM reminder_templates WHERE active_status AND language=$1 ORDER BY random() LIMIT 1`, [language])).rows;
  if (!rows[0]) rows = (await c.query(`SELECT template_id, message FROM reminder_templates WHERE active_status AND language='EN' ORDER BY random() LIMIT 1`)).rows;
  return rows[0] as { template_id: number; message: string } | undefined;
}

async function shape(c: import('pg').PoolClient, reminderId: number) {
  const { rows } = await c.query(
    `SELECT r.*, cu.customer_name, cu.mobile_number, cu.flat_number, s.society_name, p.preferred_language
       FROM whatsapp_reminder_logs r JOIN customers cu USING (customer_id)
       LEFT JOIN societies s ON s.society_id = cu.society_id LEFT JOIN customer_reminder_preferences p USING (customer_id)
      WHERE r.reminder_id=$1`, [reminderId]);
  const x = rows[0];
  return {
    reminderId: x.reminder_id, status: x.status, queueDate: x.queue_date,
    customer: { customerId: x.customer_id, name: x.customer_name, society: x.society_name, flat: x.flat_number, mobile: x.mobile_number },
    language: x.preferred_language, outstanding: x.outstanding_amount, templateId: x.template_id, message: x.message_text,
    waUrl: x.message_text ? waUrl(x.mobile_number, x.message_text) : null,
  };
}

/**
 * Atomically hands the next reminder to this admin. SKIP LOCKED => two admins never get the same one.
 * Takes QUEUED ones, plus CLAIMED/OPENED ones whose claim is older than 15 min (admin walked away).
 * The balance is re-read now; a customer who has paid in the meantime is auto-skipped.
 */
export async function claimNext(adminId: number, date: string = istToday()) {
  const settings = await getSettings();
  for (let guard = 0; guard < 500; guard++) {
    const out = await tx(async (c) => {
      // resume the admin's own unfinished claim first
      let row = (await c.query(
        `SELECT reminder_id FROM whatsapp_reminder_logs WHERE queue_date=$1 AND claimed_by=$2 AND status IN ('CLAIMED','OPENED') AND claimed_at > now() - interval '${CLAIM_MINUTES} minutes'
          ORDER BY reminder_id LIMIT 1 FOR UPDATE SKIP LOCKED`, [date, adminId])).rows[0];
      if (row) return { id: row.reminder_id as number, resumed: true };
      row = (await c.query(
        `SELECT reminder_id, customer_id FROM whatsapp_reminder_logs
          WHERE queue_date=$1 AND (status='QUEUED' OR (status IN ('CLAIMED','OPENED') AND claimed_at < now() - interval '${CLAIM_MINUTES} minutes'))
          ORDER BY reminder_id LIMIT 1 FOR UPDATE SKIP LOCKED`, [date])).rows[0];
      if (!row) return null;
      const info = (await c.query(
        `SELECT cb.outstanding, cu.status, cu.customer_name, cu.flat_number, s.society_name, p.preferred_language, COALESCE(p.whatsapp_opt_in,true) AS whatsapp_opt_in, COALESCE(p.reminder_enabled,true) AS reminder_enabled, p.paused_until::text AS paused_until,
                (SELECT pk.package_name FROM customer_subscriptions sub JOIN packages pk USING (package_id) WHERE sub.customer_id=cu.customer_id AND sub.status='ACTIVE') AS package_name
           FROM customers cu JOIN customer_balances cb USING (customer_id) LEFT JOIN societies s ON s.society_id=cu.society_id
           LEFT JOIN customer_reminder_preferences p USING (customer_id) WHERE cu.customer_id=$1`, [row.customer_id])).rows[0];
      const stillEligible = info.status === 'ACTIVE' && Number(info.outstanding) >= Number(settings.minOutstanding) && Number(info.outstanding) > 0
        && info.whatsapp_opt_in && info.reminder_enabled && !(info.paused_until && info.paused_until >= date);
      if (!stillEligible) {
        await c.query(`UPDATE whatsapp_reminder_logs SET status='SKIPPED', skip_reason=$2, processed_by=$3 WHERE reminder_id=$1`,
          [row.reminder_id, Number(info.outstanding) <= 0 ? 'Auto: balance cleared' : 'Auto: no longer eligible', adminId]);
        return { id: -1, resumed: false };
      }
      const t = await pickTemplate(c, row.customer_id, info.preferred_language ?? 'EN');
      if (!t) throw conflict('No active reminder templates', 'NO_TEMPLATES');
      const text = renderTemplate(t.message, {
        customer_name: info.customer_name, society_name: info.society_name ?? 'your society', flat_number: info.flat_number ?? '-',
        package_name: info.package_name ?? 'car cleaning', outstanding_amount: formatAmount(info.outstanding), business_name: settings.businessName,
      });
      await c.query(
        `UPDATE whatsapp_reminder_logs SET status='CLAIMED', claimed_by=$2, claimed_at=now(), template_id=$3, template_text=$4, message_text=$5, outstanding_amount=$6 WHERE reminder_id=$1`,
        [row.reminder_id, adminId, t.template_id, t.message, text, info.outstanding]);
      return { id: row.reminder_id as number, resumed: false };
    });
    if (!out) return null;
    if (out.id === -1) continue; // auto-skipped one, take the next
    return pool.connect().then(async (c) => { try { return await shape(c, out.id); } finally { c.release(); } });
  }
  return null;
}

async function ownedForUpdate(c: import('pg').PoolClient, id: number, adminId: number, allowed: string[]) {
  const r = (await c.query(`SELECT * FROM whatsapp_reminder_logs WHERE reminder_id=$1 FOR UPDATE`, [id])).rows[0];
  if (!r) throw notFound('Reminder not found');
  if (r.claimed_by !== adminId) throw forbidden('This reminder is claimed by another admin');
  if (!allowed.includes(r.status)) throw conflict(`Reminder is already ${r.status}`, 'BAD_STATE');
  return r;
}

export const markOpened = (adminId: number, id: number) => tx(async (c) => {
  await ownedForUpdate(c, id, adminId, ['CLAIMED', 'OPENED']);
  await c.query(`UPDATE whatsapp_reminder_logs SET status='OPENED', opened_at=COALESCE(opened_at, now()) WHERE reminder_id=$1`, [id]);
  return shape(c, id);
});

/** The admin states they pressed Send in WhatsApp. We never know delivery; this is the admin's own confirmation. */
export const confirmSent = (adminId: number, id: number, messageText?: string) => tx(async (c) => {
  await ownedForUpdate(c, id, adminId, ['CLAIMED', 'OPENED']);
  await c.query(`UPDATE whatsapp_reminder_logs SET status='SENT', admin_confirmed_sent_at=now(), processed_by=$2, message_text=COALESCE($3,message_text) WHERE reminder_id=$1`, [id, adminId, messageText ?? null]);
  return shape(c, id);
});

export const skipOrFail = (adminId: number, id: number, status: 'SKIPPED' | 'FAILED', reason?: string) => tx(async (c) => {
  await ownedForUpdate(c, id, adminId, ['CLAIMED', 'OPENED']);
  await c.query(`UPDATE whatsapp_reminder_logs SET status=$2, skip_reason=$3, processed_by=$4, failed_at=CASE WHEN $2='FAILED' THEN now() END WHERE reminder_id=$1`, [id, status, reason ?? null, adminId]);
  return shape(c, id);
});

export async function queueSummary(date: string = istToday()) {
  const { rows } = await pool.query(`SELECT status, count(*)::int n FROM whatsapp_reminder_logs WHERE queue_date=$1 GROUP BY status`, [date]);
  const by: Record<string, number> = { QUEUED: 0, CLAIMED: 0, OPENED: 0, SENT: 0, SKIPPED: 0, FAILED: 0 };
  for (const r of rows) by[r.status] = r.n;
  const total = Object.values(by).reduce((a, b) => a + b, 0);
  const done = by.SENT + by.SKIPPED + by.FAILED;
  return { date, total, done, remaining: total - done, byStatus: by };
}

export { audit, badRequest };
