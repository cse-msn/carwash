import { pool } from './db.js';
import { istToday, IST } from './billing.js';
import type { Storage } from './storage/index.js';

const BATCH = 200;
const LOCK_ID = 7_008_001; // advisory lock: only one cleanup at a time across servers

/** Deletes every due, non-held photo (original + thumbnail), then marks it DELETED. Missing objects count as deleted.
 *  A storage failure marks only that photo FAILED (retried next run). Service records are never touched. */
export async function runPhotoCleanup(storage: Storage, opts: { adminId?: number | null; trigger?: string; now?: Date } = {}) {
  const lock = await pool.connect();
  try {
    const got = (await lock.query('SELECT pg_try_advisory_lock($1) AS ok', [LOCK_ID])).rows[0].ok;
    if (!got) return { skipped: true as const, deleted: 0, failed: 0 };
    const run = await pool.query(`INSERT INTO job_runs(job_name,details) VALUES ('PHOTO_CLEANUP',$1) RETURNING run_id`,
      [JSON.stringify({ date: istToday(opts.now), trigger: opts.trigger ?? 'SCHEDULE', adminId: opts.adminId ?? null })]);
    const runId = run.rows[0].run_id;
    let deleted = 0, failed = 0;
    try {
      const seen = new Set<string>();
      for (;;) {
        const { rows } = await pool.query(
          `SELECT photo_id, storage_key, thumbnail_storage_key FROM service_photos
            WHERE deletion_status IN ('ACTIVE','FAILED') AND retention_hold = false AND deletion_due_at <= now()
            ORDER BY deletion_due_at LIMIT $1`, [BATCH]);
        const fresh = rows.filter((r) => !seen.has(r.photo_id));
        if (!fresh.length) break;
        for (const p of fresh) {
          seen.add(p.photo_id);
          try {
            await storage.delete(p.storage_key);
            if (p.thumbnail_storage_key) await storage.delete(p.thumbnail_storage_key);
            await pool.query(`UPDATE service_photos SET deletion_status='DELETED', deleted_at=now(), deletion_error=NULL, deletion_attempts=deletion_attempts+1 WHERE photo_id=$1`, [p.photo_id]);
            deleted++;
          } catch (e) {
            failed++;
            await pool.query(`UPDATE service_photos SET deletion_status='FAILED', deletion_attempts=deletion_attempts+1, deletion_error=$2 WHERE photo_id=$1`, [p.photo_id, String((e as Error).message).slice(0, 300)]);
          }
        }
      }
      await pool.query(`UPDATE job_runs SET finished_at=now(), status=$2, processed_count=$3, failed_count=$4 WHERE run_id=$1`, [runId, failed ? 'PARTIAL' : 'OK', deleted, failed]);
      return { skipped: false as const, deleted, failed, runId };
    } catch (e) {
      await pool.query(`UPDATE job_runs SET finished_at=now(), status='FAILED', processed_count=$2, failed_count=$3 WHERE run_id=$1`, [runId, deleted, failed]);
      throw e;
    }
  } finally {
    await lock.query('SELECT pg_advisory_unlock($1)', [LOCK_ID]).catch(() => {});
    lock.release();
  }
}

/** Scheduler entry: once per IST day at/after 02:00 (OK or PARTIAL counts as done for the day; FAILED runs retry on the next tick). */
export async function runPhotoCleanupIfDue(storage: Storage, now: Date = new Date()) {
  const hhmm = new Intl.DateTimeFormat('en-GB', { timeZone: IST, hour: '2-digit', minute: '2-digit', hour12: false }).format(now);
  if (hhmm < '02:00') return null;
  const done = await pool.query(`SELECT 1 FROM job_runs WHERE job_name='PHOTO_CLEANUP' AND status IN ('OK','PARTIAL') AND details->>'date'=$1`, [istToday(now)]);
  if (done.rowCount) return null;
  return runPhotoCleanup(storage, { trigger: 'SCHEDULE', now });
}

export async function storageStats() {
  const s = (await pool.query(
    `SELECT count(*)::int total,
            count(*) FILTER (WHERE uploaded_at >= (now() AT TIME ZONE '${IST}')::date AT TIME ZONE '${IST}')::int uploaded_today,
            count(*) FILTER (WHERE deletion_status='ACTIVE')::int retained,
            count(*) FILTER (WHERE deletion_status='DELETED')::int deleted,
            count(*) FILTER (WHERE deletion_status='FAILED')::int failed,
            count(*) FILTER (WHERE deletion_status IN ('ACTIVE','FAILED') AND retention_hold=false AND deletion_due_at <= now())::int pending,
            count(*) FILTER (WHERE retention_hold AND deletion_status<>'DELETED')::int on_hold,
            COALESCE(SUM(file_size) FILTER (WHERE deletion_status<>'DELETED'),0)::bigint bytes_used,
            COALESCE(SUM(file_size) FILTER (WHERE uploaded_at >= now() - interval '30 days'),0)::bigint bytes_last30
       FROM service_photos`)).rows[0];
  const last = (await pool.query(`SELECT started_at, finished_at, status, processed_count, failed_count FROM job_runs WHERE job_name='PHOTO_CLEANUP' ORDER BY started_at DESC LIMIT 1`)).rows[0];
  return {
    totalUploaded: s.total, uploadedToday: s.uploaded_today, retained: s.retained, autoDeleted: s.deleted, failed: s.failed,
    pendingDeletion: s.pending, onHold: s.on_hold, bytesUsed: Number(s.bytes_used),
    // steady state with 30-day retention is about one month of uploads
    estimatedMonthlyBytes: Number(s.bytes_last30),
    lastRun: last ? { startedAt: last.started_at, finishedAt: last.finished_at, status: last.status, deleted: last.processed_count, failed: last.failed_count } : null,
  };
}
