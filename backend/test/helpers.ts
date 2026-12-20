import request from 'supertest';
import sharp from 'sharp';
import { createApp } from '../src/app.js';
import { pool } from '../src/db.js';
import { seedDummy } from '../scripts/seed-dev.js';

import { LocalStorage } from '../src/storage/index.js';
export const app = createApp(new LocalStorage(), { loginLimit: 10_000 });
export const api = () => request(app);
export const PW = 'Test@12345';

export async function seed() { await seedDummy(); }

export async function loginEmployee(mobile = '9000000101') {
  const r = await api().post('/api/auth/employee/login').send({ mobile, password: PW });
  if (r.status !== 200) throw new Error('employee login failed ' + JSON.stringify(r.body));
  return { token: r.body.accessToken as string, refresh: r.body.refreshToken as string, id: r.body.user.id as number };
}
export async function loginAdmin(mobile = '9000000001') {
  const r = await api().post('/api/auth/admin/login').send({ mobile, password: PW });
  if (r.status !== 200) throw new Error('admin login failed ' + JSON.stringify(r.body));
  return { token: r.body.accessToken as string, refresh: r.body.refreshToken as string };
}
export const bearer = (t: string) => ({ Authorization: `Bearer ${t}` });
export const jpeg = (w = 800, h = 600) => sharp({ create: { width: w, height: h, channels: 3, background: { r: 30, g: 120, b: 200 } } }).jpeg().toBuffer();
export async function vehicleOf(flat: string, building: string, society = 'Dummy Heights') {
  const { rows } = await pool.query(
    `SELECT v.vehicle_id, c.customer_id FROM vehicles v JOIN customers c USING(customer_id) JOIN societies s USING(society_id)
      WHERE c.flat_number=$1 AND c.building_number=$2 AND s.society_name=$3`, [flat, building, society]);
  return rows[0] as { vehicle_id: number; customer_id: number };
}
export { pool };
