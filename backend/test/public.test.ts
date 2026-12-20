import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { api, bearer, jpeg, loginAdmin, loginEmployee, pool, seed, vehicleOf } from './helpers.js';
import { createApp } from '../src/app.js';
import { LocalStorage } from '../src/storage/index.js';
import request from 'supertest';

let mobile = '', code = '', token = '', vid = 0, cid = 0, otherVid = 0, serviceId = '';
const verify = (m: string, c: string, extra: object = {}) => api().post('/api/public/verify').send({ mobile: m, code: c, ...extra });

beforeAll(async () => {
  await seed();
  const v = await vehicleOf('101', 'B1'); vid = v.vehicle_id; cid = v.customer_id;
  otherVid = (await vehicleOf('202', 'B2')).vehicle_id;
  mobile = (await pool.query('SELECT mobile_number FROM customers WHERE customer_id=$1', [cid])).rows[0].mobile_number;
  code = mobile.slice(-4);
  const emp = await loginEmployee();
  const s = await api().post('/api/services').set(bearer(emp.token)).send({ idempotencyKey: 'pub-svc-0000001', vehicleId: vid });
  serviceId = s.body.serviceId;
  await api().post(`/api/services/${serviceId}/photos`).set(bearer(emp.token)).set('Idempotency-Key', 'pub-photo-0001').attach('file', await jpeg(), 'p.jpg');
  const r = await verify(mobile, code);
  token = r.body.accessToken;
});
afterAll(async () => { await pool.end(); });

describe('public: verify', () => {
  it('accepts the last 4 digits and issues a token', () => { expect(token).toBeTruthy(); });
  it('rejects wrong code and unknown mobile with the SAME response (no enumeration)', async () => {
    const a = await verify(mobile, '0000x');
    const b = await verify('9111111111', '1111');
    expect(a.status).toBe(401); expect(b.status).toBe(401);
    expect(a.body).toEqual(b.body);
  });
  it('locks after 5 wrong tries, even for the correct code', async () => {
    const m = (await pool.query(`SELECT mobile_number FROM customers WHERE customer_id<>$1 ORDER BY customer_id LIMIT 1`, [cid])).rows[0].mobile_number as string;
    for (let i = 0; i < 5; i++) expect((await verify(m, 'bad' + i)).status).toBe(401);
    const locked = await verify(m, m.slice(-4));
    expect(locked.status).toBe(429);
    expect((await verify(mobile, code)).status).toBe(200); // other customers unaffected
  });
  it('per-IP rate limit applies', async () => {
    const app = createApp(new LocalStorage(), { loginLimit: 10_000, publicIpLimit: 3 });
    let last = 0;
    for (let i = 0; i < 5; i++) last = (await request(app).post('/api/public/verify').send({ mobile: '9222222222', code: '2222' })).status;
    expect(last).toBe(429);
  });
  it('optional vehicle second factor', async () => {
    const { config } = await import('../src/config.js');
    config.publicRequireVehicle = true;
    try {
      expect((await verify(mobile, code)).status).toBe(401);
      const reg = (await pool.query('SELECT registration_number FROM vehicles WHERE vehicle_id=$1', [vid])).rows[0].registration_number as string;
      expect((await verify(mobile, code, { vehicle: reg.toLowerCase() })).status).toBe(200);
    } finally { config.publicRequireVehicle = false; }
  });
});

describe('public: data', () => {
  it('business info needs no auth', async () => {
    const r = await api().get('/api/public/business');
    expect(r.body).toEqual({ name: 'Pune Car Wash', whatsapp: '918669068878' });
  });
  it('requires a customer token', async () => {
    expect((await api().get('/api/public/me')).status).toBe(401);
    const emp = await loginEmployee(); const adm = await loginAdmin();
    expect((await api().get('/api/public/me').set(bearer(emp.token))).status).toBe(401);
    expect((await api().get('/api/public/me').set(bearer(adm.token))).status).toBe(401);
  });
  it('customer token is useless on staff routes', async () => {
    expect((await api().get('/api/admin/dashboard').set(bearer(token))).status).toBe(401);
    expect((await api().get(`/api/vehicles/${vid}/history`).set(bearer(token))).status).toBe(401);
  });
  it('/me returns own profile without full mobile or address', async () => {
    const r = await api().get('/api/public/me').set(bearer(token));
    expect(r.status).toBe(200);
    expect(r.body.vehicles.map((v: any) => v.id)).toContain(vid);
    expect(JSON.stringify(r.body)).not.toContain(mobile);
    expect(r.body).not.toHaveProperty('mobile');
    expect(r.body).not.toHaveProperty('address');
  });
  it('history shows photos, no employee name; deleted photos show the message', async () => {
    const r = await api().get(`/api/public/vehicles/${vid}/history`).set(bearer(token));
    expect(r.status).toBe(200);
    const item = r.body.items.find((i: any) => i.serviceId === serviceId);
    expect(item.photos[0].url).toBeTruthy();
    expect(JSON.stringify(r.body)).not.toMatch(/employeeName|Dummy Employee/);
    await pool.query(`UPDATE service_photos SET deletion_status='DELETED' WHERE service_id=$1`, [serviceId]);
    const r2 = await api().get(`/api/public/vehicles/${vid}/history`).set(bearer(token));
    const p = r2.body.items.find((i: any) => i.serviceId === serviceId).photos[0];
    expect(p.status).toBe('DELETED'); expect(p.message).toMatch(/30 days/); expect(p.url).toBeUndefined();
  });
  it("cannot read another customer's vehicle (same 404 as nonexistent)", async () => {
    const a = await api().get(`/api/public/vehicles/${otherVid}/history`).set(bearer(token));
    const b = await api().get(`/api/public/vehicles/999999/history`).set(bearer(token));
    expect(a.status).toBe(404); expect(b.status).toBe(404); expect(a.body).toEqual(b.body);
  });
  it('ledger has no internal notes or admin ids', async () => {
    const r = await api().get('/api/public/ledger').set(bearer(token));
    expect(r.status).toBe(200);
    expect(JSON.stringify(r.body)).not.toMatch(/notes|recorded_by|transaction/i);
  });
});
