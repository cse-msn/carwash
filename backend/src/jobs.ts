import { istMonthStart, runMonthlyBilling } from './billing.js';
import { pool } from './db.js';
import { runPhotoCleanupIfDue } from './photos.js';
import { runDailyQueueIfDue } from './reminders.js';
import type { Storage } from './storage/index.js';

/**
 * Minimal in-process scheduler (Phase 4 only has the billing job; reminders/cleanup are added in later phases).
 * Safe to run on more than one server: every job is idempotent in the database.
 * NOTE: on a host that sleeps when idle (free Render tier) this will not fire - use an always-on host in production.
 */
export async function runDueJobs(now: Date = new Date(), storage?: Storage) {
  const done: string[] = [];
  const month = istMonthStart(now);
  // Monthly billing: on/after the 1st, once per month (a manual admin run also counts as done: it is idempotent anyway).
  const ran = await pool.query(`SELECT 1 FROM job_runs WHERE job_name='MONTHLY_BILLING' AND status='OK' AND details->>'monthStart'=$1`, [month]);
  if (!ran.rowCount) { await runMonthlyBilling(month); done.push('MONTHLY_BILLING'); }
  if (await runDailyQueueIfDue(now)) done.push('REMINDER_QUEUE');
  if (storage && (await runPhotoCleanupIfDue(storage, now))) done.push('PHOTO_CLEANUP');
  return done;
}

export function startScheduler(storage: Storage) {
  const tick = () => runDueJobs(new Date(), storage).catch((e) => console.error('job failed:', (e as Error).message));
  setTimeout(tick, 15_000);
  return setInterval(tick, 10 * 60_000);
}
