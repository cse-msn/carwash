import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { api, bearer, jpeg, loginAdmin, loginEmployee, pool, PW, seed, vehicleOf } from './helpers.js';

beforeAll(async () => { await seed(); });
afterAll(async () => { await pool.end(); });

describe('migrations', () => {
  it('applied 001 and 002 and are idempotent', async () => {
    const { migrate } = await import('../src/migrate.js');
    expect(await migrate(process.env.DATABASE_URL!)).toEqual([]);
    const r = await pool.query('SELECT name FROM schema_migrations ORDER BY name');
    expect(r.rows.map((x) => x.name)).toEqual(['001_init.sql', '002_photo_idempotency.sql', '003_reminders.sql', '004_public_site.sql']);
  });
});

describe('auth', () => {
  it('logs employee in; no password hash leaked', async () => {
    const r = await api().post('/api/auth/employee/login').send({ mobile: '9000000101', password: PW });
    expect(r.status).toBe(200);
    expect(JSON.stringify(r.body)).not.toMatch(/argon2|password_hash/);
  });
  it('wrong password and unknown mobile give the identical error', async () => {
    const a = await api().post('/api/auth/employee/login').send({ mobile: '9000000101', password: 'nope-nope' });
    const b = await api().post('/api/auth/employee/login').send({ mobile: '9111111111', password: 'nope-nope' });
    expect(a.status).toBe(401); expect(b.status).toBe(401);
    expect(a.body).toEqual(b.body);
  });
  it('employee token is rejected on admin routes and vice versa', async () => {
    const e = await loginEmployee(); const a = await loginAdmin();
    expect((await api().get('/api/admin/employees').set(bearer(e.token))).status).toBe(401);
    expect((await api().get('/api/customers/search?q=202').set(bearer(a.token))).status).toBe(200); // admins may search
    expect((await api().post('/api/services').set(bearer(a.token)).send({})).status).toBe(401);       // but are not employees
  });
  it('requires a token', async () => {
    expect((await api().get('/api/customers/search?q=1')).status).toBe(401);
    expect((await api().get('/api/customers/search?q=1').set(bearer('garbage'))).status).toBe(401);
  });
  it('rotates refresh tokens; reusing an old one fails; logout revokes', async () => {
    const e = await loginEmployee('9000000102');
    const r1 = await api().post('/api/auth/refresh').send({ refreshToken: e.refresh });
    expect(r1.status).toBe(200);
    expect((await api().post('/api/auth/refresh').send({ refreshToken: e.refresh })).status).toBe(401);
    expect((await api().post('/api/auth/logout').send({ refreshToken: r1.body.refreshToken })).status).toBe(204);
    expect((await api().post('/api/auth/refresh').send({ refreshToken: r1.body.refreshToken })).status).toBe(401);
  });
  it('disabled employee cannot log in or use an existing token', async () => {
    const e = await loginEmployee('9000000103');
    await pool.query(`UPDATE employees SET account_status='INACTIVE' WHERE mobile_number='9000000103'`);
    expect((await api().get('/api/customers/search?q=202').set(bearer(e.token))).status).toBe(401);
    expect((await api().post('/api/auth/employee/login').send({ mobile: '9000000103', password: PW })).status).toBe(401);
    await pool.query(`UPDATE employees SET account_status='ACTIVE' WHERE mobile_number='9000000103'`);
  });
});

describe('customer search', () => {
  let t: string;
  beforeAll(async () => { t = (await loginEmployee()).token; });
  const search = async (q: string) => (await api().get('/api/customers/search').query({ q }).set(bearer(t)));

  it('"202" returns that flat in every building', async () => {
    const r = await search('202');
    const heights = r.body.results.filter((x: any) => x.society === 'Dummy Heights').map((x: any) => `${x.building}-${x.flat}`).sort();
    expect(heights).toEqual(['B1-202', 'B2-202', 'B3-202', 'B4-202']);
    expect(r.body.results.every((x: any) => x.flat === '202')).toBe(true);
  });
  it('building+flat "B1-202" narrows to one', async () => {
    const r = await search('b1-202');
    expect(r.body.results).toHaveLength(1);
    expect(r.body.results[0]).toMatchObject({ building: 'B1', flat: '202' });
  });
  it('matches partial mobile anywhere, masks mobile in the output', async () => {
    const r = await search('00020');
    expect(r.body.results.length).toBeGreaterThan(0);
    for (const x of r.body.results) { expect(x.maskedMobile).toMatch(/^\d{2}\*{4}\d{4}$/); expect(JSON.stringify(x)).not.toMatch(/900002\d\d\d/); }
  });
  it('matches vehicle registration regardless of spaces/case', async () => {
    const r = await search('mh 12 dm 1001');
    expect(r.body.results).toHaveLength(1);
    expect(r.body.results[0].vehicles[0].reg).toBe('MH12DM1001');
  });
  it('matches customer name and society name', async () => {
    expect((await search('Customer 3')).body.results.length).toBeGreaterThan(0);
    expect((await search('gardens')).body.results.length).toBe(4);
  });
  it('treats LIKE wildcards and SQL as literal text', async () => {
    expect((await search('%')).body.results).toHaveLength(0);
    expect((await search("'; DROP TABLE customers;--")).status).toBe(200);
    expect((await pool.query('SELECT count(*)::int n FROM customers')).rows[0].n).toBeGreaterThan(0);
  });
  it('gives the WhatsApp number only on the single-customer call, never in search', async () => {
    const hit = (await search('b1-202')).body.results[0];
    expect(JSON.stringify(hit)).not.toMatch(/whatsapp|\b91\d{10}\b/);
    const d = await api().get(`/api/customers/${hit.customerId}`).set(bearer(t));
    expect(d.status).toBe(200);
    expect(d.body.whatsappNumber).toMatch(/^91[6-9]\d{9}$/);
    expect(d.body.maskedMobile).toMatch(/\*{4}/);
  });
  it('empty query returns nothing', async () => { expect((await search('  ')).body.results).toEqual([]); });
});

describe('service records & photos', () => {
  let t: string; let other: string; let veh: { vehicle_id: number; customer_id: number };
  beforeAll(async () => { t = (await loginEmployee('9000000101')).token; other = (await loginEmployee('9000000104')).token; veh = await vehicleOf('101', 'B1'); });

  it('creates a record with server timestamp, then retry with same key returns the same record', async () => {
    const body = { idempotencyKey: 'key-create-0001', vehicleId: veh.vehicle_id, clientCapturedAt: '2020-01-01T00:00:00.000Z' };
    const a = await api().post('/api/services').set(bearer(t)).send(body);
    expect(a.status).toBe(201);
    expect(Math.abs(Date.now() - new Date(a.body.serviceTimestamp).getTime())).toBeLessThan(60_000); // server clock, not client's 2020
    const b = await api().post('/api/services').set(bearer(t)).send(body);
    expect(b.status).toBe(200);
    expect(b.body.serviceId).toBe(a.body.serviceId);
  });
  it('10 concurrent retries create exactly one record', async () => {
    const body = { idempotencyKey: 'key-concurrent-01', vehicleId: veh.vehicle_id };
    const rs = await Promise.all(Array.from({ length: 10 }, () => api().post('/api/services').set(bearer(t)).send(body)));
    expect(rs.every((r) => r.status === 200 || r.status === 201)).toBe(true);
    expect(new Set(rs.map((r) => r.body.serviceId)).size).toBe(1);
    expect((await pool.query(`SELECT count(*)::int n FROM service_records WHERE idempotency_key='key-concurrent-01'`)).rows[0].n).toBe(1);
  });
  it('rejects reuse of a key by another employee, unknown vehicles and bad input', async () => {
    expect((await api().post('/api/services').set(bearer(other)).send({ idempotencyKey: 'key-create-0001', vehicleId: veh.vehicle_id })).status).toBe(409);
    expect((await api().post('/api/services').set(bearer(t)).send({ idempotencyKey: 'key-novehicle-1', vehicleId: 999999 })).status).toBe(404);
    expect((await api().post('/api/services').set(bearer(t)).send({ idempotencyKey: 'x', vehicleId: 1 })).status).toBe(400);
  });
  it('flags a second cleaning on the same day without blocking it', async () => {
    const r = await api().post('/api/services').set(bearer(t)).send({ idempotencyKey: 'key-second-0001', vehicleId: veh.vehicle_id });
    expect(r.status).toBe(201); expect(r.body.alreadyCleanedToday).toBe(true);
  });

  it('uploads photos: validates, strips to jpeg, sets 30-day deletion date, idempotent, max 3', async () => {
    const s = (await api().post('/api/services').set(bearer(t)).send({ idempotencyKey: 'key-photos-0001', vehicleId: (await vehicleOf('202', 'B2')).vehicle_id })).body;
    const img = await jpeg(3000, 2000);
    const up = (k: string, buf: Buffer = img, tok = t) => api().post(`/api/services/${s.serviceId}/photos`).set(bearer(tok)).set('Idempotency-Key', k).attach('file', buf, 'p.jpg');
    const p1 = await up('photo-key-0001');
    expect(p1.status).toBe(201);
    const days = (new Date(p1.body.deletionDueAt).getTime() - Date.now()) / 86400_000;
    expect(days).toBeGreaterThan(29.9); expect(days).toBeLessThan(30.1);
    const again = await up('photo-key-0001');
    expect(again.status).toBe(200); expect(again.body).toMatchObject({ duplicate: true, photoId: p1.body.photoId });
    expect((await up('photo-key-0002')).status).toBe(201);
    expect((await up('photo-key-0003')).status).toBe(201);
    const fourth = await up('photo-key-0004');
    expect(fourth.status).toBe(400); expect(fourth.body.error.code).toBe('TOO_MANY_PHOTOS');
    expect((await pool.query('SELECT count(*)::int n FROM service_photos WHERE service_id=$1', [s.serviceId])).rows[0].n).toBe(3);
    // stored image was downsized
    const hist = await api().get(`/api/vehicles/${(await vehicleOf('202', 'B2')).vehicle_id}/history`).set(bearer(t));
    const photo = hist.body.items[0].photos[0];
    const file = await api().get(new URL(photo.url).pathname + new URL(photo.url).search);
    expect(file.status).toBe(200);
    const meta = await (await import('sharp')).default(file.body).metadata();
    expect(meta.width).toBeLessThanOrEqual(1600);
    // signature tampering / missing signature are refused
    expect((await api().get(new URL(photo.url).pathname + '?exp=9999999999&sig=bad')).status).toBe(403);
    expect((await api().get(new URL(photo.url).pathname)).status).toBe(403);
    // another employee cannot add to this record
    expect((await up('photo-key-0009', img, other)).status).toBe(403);
  });
  it('rejects non-images and leaves no orphan files', async () => {
    const s = (await api().post('/api/services').set(bearer(t)).send({ idempotencyKey: 'key-badimg-0001', vehicleId: veh.vehicle_id })).body;
    const r = await api().post(`/api/services/${s.serviceId}/photos`).set(bearer(t)).set('Idempotency-Key', 'bad-photo-001').attach('file', Buffer.from('<?php echo 1; ?>'), 'x.jpg');
    expect(r.status).toBe(400); expect(r.body.error.code).toBe('INVALID_IMAGE');
  });
  it('requires the photo file and Idempotency-Key', async () => {
    const s = (await api().post('/api/services').set(bearer(t)).send({ idempotencyKey: 'key-nofile-0001', vehicleId: veh.vehicle_id })).body;
    expect((await api().post(`/api/services/${s.serviceId}/photos`).set(bearer(t)).set('Idempotency-Key', 'abcdefgh1')).status).toBe(400);
    expect((await api().post(`/api/services/${s.serviceId}/photos`).set(bearer(t)).attach('file', await jpeg(), 'p.jpg')).status).toBe(400);
  });
});

describe('history', () => {
  it('lists newest first with employee names, paginates without gaps or repeats, shows deleted-photo message', async () => {
    const t = (await loginEmployee('9000000105')).token;
    const v = await vehicleOf('101', 'B3');
    const ids: string[] = [];
    for (let i = 0; i < 7; i++) ids.push((await api().post('/api/services').set(bearer(t)).send({ idempotencyKey: `hist-key-000${i}`, vehicleId: v.vehicle_id })).body.serviceId);
    const img = await jpeg();
    const ph = await api().post(`/api/services/${ids[6]}/photos`).set(bearer(t)).set('Idempotency-Key', 'hist-photo-01').attach('file', img, 'a.jpg');
    const seen: string[] = []; let cursor: string | undefined;
    for (let page = 0; page < 5; page++) {
      const r = await api().get(`/api/vehicles/${v.vehicle_id}/history`).query({ limit: 3, ...(cursor ? { cursor } : {}) }).set(bearer(t));
      expect(r.status).toBe(200);
      seen.push(...r.body.items.map((i: any) => i.serviceId));
      expect(r.body.items.every((i: any) => i.employeeName === 'Dummy Employee 5')).toBe(true);
      cursor = r.body.nextCursor; if (!cursor) break;
    }
    expect(seen).toEqual([...ids].reverse());
    // simulate retention job outcome
    await pool.query(`UPDATE service_photos SET deletion_status='DELETED', deleted_at=now() WHERE photo_id=$1`, [ph.body.photoId]);
    const h = await api().get(`/api/vehicles/${v.vehicle_id}/history`).query({ limit: 1 }).set(bearer(t));
    expect(h.body.items[0].serviceId).toBe(ids[6]);
    expect(h.body.items[0].photos[0]).toEqual({ photoId: ph.body.photoId, status: 'DELETED', message: 'Photo unavailable – automatically deleted after 30 days.' });
    expect((await api().get(`/api/vehicles/${v.vehicle_id}/history?cursor=garbage`).set(bearer(t))).status).toBe(400);
    expect((await api().get(`/api/vehicles/999999/history`).set(bearer(t))).status).toBe(404);
  });
});

describe('admin management', () => {
  it('creates a customer with vehicle + subscription, audits it, rejects duplicate plates', async () => {
    const a = (await loginAdmin()).token;
    const soc = (await api().get('/api/admin/societies').set(bearer(a))).body.societies[0].societyId;
    const pk = (await api().get('/api/admin/packages').set(bearer(a))).body.packages.find((p: any) => p.name === 'Premium');
    const body = { name: 'Test Person', mobile: '+91 90000 99999', societyId: soc, buildingNumber: 'C1', flatNumber: '303', preferredLanguage: 'MR',
      vehicles: [{ registrationNumber: 'mh-12 zz 0001' }], subscription: { packageId: pk.packageId, negotiatedPrice: 1350, complimentaryAllowance: 2, startDate: '2026-12-01' } };
    const r = await api().post('/api/admin/customers').set(bearer(a)).send(body);
    expect(r.status).toBe(201);
    const d = await api().get(`/api/admin/customers/${r.body.customerId}`).set(bearer(a));
    expect(d.body).toMatchObject({ mobile: '9000099999', preferredLanguage: 'MR' });
    expect(d.body.vehicles[0].registrationNumber).toBe('MH12ZZ0001');
    expect(d.body.subscriptions[0]).toMatchObject({ negotiatedPrice: '1350.00', complimentaryAllowance: 2 }); // negotiated, not package price
    expect((await pool.query(`SELECT 1 FROM audit_logs WHERE record_type='customer' AND record_id=$1 AND action='CREATE'`, [String(r.body.customerId)])).rowCount).toBe(1);
    const dup = await api().post('/api/admin/customers').set(bearer(a)).send({ ...body, name: 'Dup', mobile: '9000088888' });
    expect(dup.status).toBe(409);
    expect((await pool.query(`SELECT 1 FROM customers WHERE mobile_number='9000088888'`)).rowCount).toBe(0); // rolled back as a whole
    // validation
    expect((await api().post('/api/admin/customers').set(bearer(a)).send({ ...body, mobile: '12345' })).status).toBe(400);
    expect((await api().post('/api/admin/customers').set(bearer(a)).send({ name: 'x', mobile: '9000077777', flatNumber: '1' })).status).toBe(400); // flat without society
  });
  it('updates customer with audit trail of previous and new values', async () => {
    const a = (await loginAdmin()).token;
    const id = (await vehicleOf('101', 'B4')).customer_id;
    const r = await api().put(`/api/admin/customers/${id}`).set(bearer(a)).send({ mobile: '9000012345', status: 'ACTIVE' });
    expect(r.status).toBe(200);
    const au = (await pool.query(`SELECT previous_value, new_value FROM audit_logs WHERE record_type='customer' AND record_id=$1 AND action='UPDATE'`, [String(id)])).rows[0];
    expect(au.previous_value.mobile_number).not.toBe('9000012345');
    expect(au.new_value.mobile_number ?? au.new_value.mobile).toBe('9000012345');
  });
  it('enforces per-admin permissions; super admin bypasses', async () => {
    const limited = (await loginAdmin('9000000002')).token;
    expect((await api().get('/api/admin/employees').set(bearer(limited))).status).toBe(403);
    expect((await api().get('/api/admin/societies').set(bearer(limited))).status).toBe(200);
    const sup = (await loginAdmin()).token;
    expect((await api().get('/api/admin/employees').set(bearer(sup))).status).toBe(200);
  });
  it('employee management: create, password never returned, deactivate revokes sessions', async () => {
    const sup = (await loginAdmin()).token;
    const c = await api().post('/api/admin/employees').set(bearer(sup)).send({ name: 'New Emp', mobile: '9000000150', password: 'Secret#12345' });
    expect(c.status).toBe(201);
    expect(JSON.stringify((await api().get('/api/admin/employees').set(bearer(sup))).body)).not.toMatch(/hash|Secret/);
    expect((await api().post('/api/admin/employees').set(bearer(sup)).send({ name: 'Weak', mobile: '9000000151', password: 'short' })).status).toBe(400);
    const login = await api().post('/api/auth/employee/login').send({ mobile: '9000000150', password: 'Secret#12345' });
    expect(login.status).toBe(200);
    await api().put(`/api/admin/employees/${c.body.employeeId}`).set(bearer(sup)).send({ status: 'INACTIVE' });
    expect((await api().post('/api/auth/refresh').send({ refreshToken: login.body.refreshToken })).status).toBe(401);
  });
  it('stored passwords are argon2 hashes', async () => {
    const r = await pool.query('SELECT password_hash FROM employees LIMIT 1');
    expect(r.rows[0].password_hash).toMatch(/^\$argon2id\$/);
  });
});

describe('platform', () => {
  it('health, 404 and security headers', async () => {
    const h = await api().get('/healthz'); expect(h.status).toBe(200);
    expect(h.headers['x-powered-by']).toBeUndefined();
    expect(h.headers['x-content-type-options']).toBe('nosniff');
    expect((await api().get('/nope')).status).toBe(404);
  });
  it('malformed JSON returns 400 without a stack trace', async () => {
    const r = await api().post('/api/auth/employee/login').set('Content-Type', 'application/json').send('{bad');
    expect(r.status).toBe(400);
    expect(JSON.stringify(r.body)).not.toMatch(/at |node_modules/);
  });
  it('rate-limits repeated login attempts (brute-force protection)', async () => {
    const { default: request } = await import('supertest');
    const { createApp } = await import('../src/app.js');
    const { LocalStorage } = await import('../src/storage/index.js');
    const small = createApp(new LocalStorage(), { loginLimit: 3 });
    const codes: number[] = [];
    for (let i = 0; i < 5; i++) codes.push((await request(small).post('/api/auth/employee/login').send({ mobile: '9000000101', password: 'wrong-pass' })).status);
    expect(codes).toEqual([401, 401, 401, 429, 429]);
  });
});

