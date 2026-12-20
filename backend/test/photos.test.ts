import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { api, bearer, loginAdmin, loginEmployee, pool, seed, vehicleOf } from './helpers.js';
import { runPhotoCleanup, runPhotoCleanupIfDue } from '../src/photos.js';
import { runDueJobs } from '../src/jobs.js';
import type { Storage } from '../src/storage/index.js';

class MemStorage implements Storage {
  files = new Map<string, Buffer>(); failKeys = new Set<string>();
  async put(k: string, d: Buffer, _ct?: string) { this.files.set(k, d); }
  async delete(k: string) { if (this.failKeys.has(k)) throw new Error('storage down'); this.files.delete(k); }
  async signedUrl(k: string) { return 'http://x/' + k; }
}
const st = new MemStorage();
let serviceId = '', vehicleId = 0, adminTok = '', limitedTok = '';

async function addPhoto(ageDays: number, opts: { hold?: boolean } = {}) {
  const id = crypto.randomUUID(); const key = `t/${id}.jpg`, tk = `t/${id}_t.jpg`;
  await st.put(key, Buffer.from('a'), 'image/jpeg'); await st.put(tk, Buffer.from('b'), 'image/jpeg');
  await pool.query(
    `INSERT INTO service_photos(photo_id,service_id,storage_key,thumbnail_storage_key,uploaded_at,deletion_due_at,file_size)
     VALUES($1,$2,$3,$4, now() - ($5||' days')::interval, now() - ($5||' days')::interval + interval '30 days', 1000)`, [id, serviceId, key, tk, String(ageDays)]);
  if (opts.hold) await pool.query(`UPDATE service_photos SET retention_hold=true, hold_reason='dispute', hold_set_by=(SELECT admin_id FROM admin_users LIMIT 1) WHERE photo_id=$1`, [id]);
  return { id, key, tk };
}
const status = async (id: string) => (await pool.query('SELECT deletion_status s, deleted_at FROM service_photos WHERE photo_id=$1', [id])).rows[0];

beforeAll(async () => {
  await seed();
  vehicleId = (await vehicleOf('101', 'B1')).vehicle_id;
  const emp = await loginEmployee();
  serviceId = (await api().post('/api/services').set(bearer(emp.token)).send({ idempotencyKey: 'ph8-svc-0000001', vehicleId })).body.serviceId;
  adminTok = (await loginAdmin()).token; limitedTok = (await loginAdmin('9000000002')).token;
  await pool.query(`DELETE FROM job_runs WHERE job_name='PHOTO_CLEANUP'`);
});
afterAll(async () => { await pool.end(); });

describe('photo retention', () => {
  it('keeps 10- and 29-day photos, deletes the 31-day one (files + status), keeps the service record', async () => {
    const p10 = await addPhoto(10), p29 = await addPhoto(29), p31 = await addPhoto(31);
    const out = await runPhotoCleanup(st);
    expect(out).toMatchObject({ skipped: false, failed: 0 }); expect(out.deleted).toBeGreaterThanOrEqual(1);
    expect((await status(p10.id)).s).toBe('ACTIVE'); expect((await status(p29.id)).s).toBe('ACTIVE');
    expect(st.files.has(p10.key)).toBe(true); expect(st.files.has(p29.tk)).toBe(true);
    const d = await status(p31.id);
    expect(d.s).toBe('DELETED'); expect(d.deleted_at).toBeTruthy();
    expect(st.files.has(p31.key)).toBe(false); expect(st.files.has(p31.tk)).toBe(false);
    expect((await pool.query('SELECT 1 FROM service_records WHERE service_id=$1', [serviceId])).rowCount).toBe(1);
  });
  it('skips photos on hold', async () => {
    const h = await addPhoto(40, { hold: true });
    await runPhotoCleanup(st);
    expect((await status(h.id)).s).toBe('ACTIVE'); expect(st.files.has(h.key)).toBe(true);
  });
  it('logs a storage failure, marks FAILED, and retries successfully next run', async () => {
    const f = await addPhoto(35); st.failKeys.add(f.key);
    const r1 = await runPhotoCleanup(st);
    expect(r1.failed).toBe(1); expect((await status(f.id)).s).toBe('FAILED');
    expect((await pool.query(`SELECT status FROM job_runs WHERE run_id=$1`, [r1.runId])).rows[0].status).toBe('PARTIAL');
    st.failKeys.clear();
    const r2 = await runPhotoCleanup(st);
    expect(r2.failed).toBe(0); expect((await status(f.id)).s).toBe('DELETED'); expect(st.files.has(f.key)).toBe(false);
  });
  it('is idempotent: an already-missing object still ends DELETED', async () => {
    const m = await addPhoto(50); st.files.delete(m.key);
    await runPhotoCleanup(st);
    expect((await status(m.id)).s).toBe('DELETED');
  });
  it('customer-visible history still shows the record with the deleted message', async () => {
    const emp = await loginEmployee();
    const r = await api().get(`/api/vehicles/${vehicleId}/history`).set(bearer(emp.token));
    const item = r.body.items.find((i: any) => i.serviceId === serviceId);
    expect(item).toBeTruthy(); expect(item.photos.some((p: any) => p.status === 'DELETED' && /30 days/.test(p.message))).toBe(true);
  });
});

describe('scheduler', () => {
  it('does not run before 02:00 IST, runs once after, not twice the same day', async () => {
    await pool.query(`DELETE FROM job_runs WHERE job_name='PHOTO_CLEANUP'`);
    const before = new Date('2026-12-20T20:00:00Z'); // 01:30 IST next day
    expect(await runPhotoCleanupIfDue(st, before)).toBeNull();
    const after = new Date('2026-12-20T21:00:00Z'); // 02:30 IST
    const first = await runDueJobs(after, st);
    expect(first).toContain('PHOTO_CLEANUP');
    expect(await runPhotoCleanupIfDue(st, after)).toBeNull();
  });
});

describe('admin photo endpoints', () => {
  it('manual cleanup + storage dashboard need the storage permission', async () => {
    expect((await api().post('/api/admin/photos/cleanup').set(bearer(limitedTok))).status).toBe(403);
    expect((await api().get('/api/admin/storage').set(bearer(limitedTok))).status).toBe(403);
    expect((await api().post('/api/admin/photos/cleanup').set(bearer((await loginEmployee()).token))).status).toBe(401);
    const run = await api().post('/api/admin/photos/cleanup').set(bearer(adminTok));
    expect(run.status).toBe(200);
    const s = await api().get('/api/admin/storage').set(bearer(adminTok));
    expect(s.status).toBe(200);
    expect(s.body).toMatchObject({ pendingDeletion: 0 });
    expect(s.body.autoDeleted).toBeGreaterThanOrEqual(3); expect(s.body.retained).toBeGreaterThanOrEqual(2); expect(s.body.lastRun.status).toBe('OK');
  });
  it('hold needs a reason, is audited, protects from cleanup, and can be released', async () => {
    const p = await addPhoto(45);
    expect((await api().post(`/api/admin/photos/${p.id}/hold`).set(bearer(adminTok)).send({})).status).toBe(400);
    expect((await api().post(`/api/admin/photos/${p.id}/hold`).set(bearer(limitedTok)).send({ reason: 'dispute' })).status).toBe(403);
    expect((await api().post(`/api/admin/photos/${p.id}/hold`).set(bearer(adminTok)).send({ reason: 'customer dispute' })).status).toBe(200);
    expect((await pool.query(`SELECT 1 FROM audit_logs WHERE action='HOLD' AND record_id=$1`, [p.id])).rowCount).toBe(1);
    await runPhotoCleanup(st); expect((await status(p.id)).s).toBe('ACTIVE');
    expect((await api().delete(`/api/admin/photos/${p.id}/hold`).set(bearer(adminTok))).status).toBe(200);
    await runPhotoCleanup(st); expect((await status(p.id)).s).toBe('DELETED');
  });
  it('rejects holds on deleted/unknown photos', async () => {
    const p = await addPhoto(60); await runPhotoCleanup(st);
    expect((await api().post(`/api/admin/photos/${p.id}/hold`).set(bearer(adminTok)).send({ reason: 'too late' })).status).toBe(409);
    expect((await api().post(`/api/admin/photos/${crypto.randomUUID()}/hold`).set(bearer(adminTok)).send({ reason: 'none' })).status).toBe(404);
    expect((await api().post(`/api/admin/photos/not-a-uuid/hold`).set(bearer(adminTok)).send({ reason: 'none' })).status).toBe(400);
  });
});
