import { Router } from 'express';
import { numericId } from '../util/params.js';
import { z } from 'zod';
import { audit } from '../audit.js';
import { auth, requirePermission } from '../auth/middleware.js';
import { hashPassword } from '../auth/passwords.js';
import { pool, tx } from '../db.js';
import { badRequest, notFound, parse, wrap } from '../util/errors.js';
import { normalizeMobile, normalizeReg } from '../util/normalize.js';

const mobile = z.string().transform((s, ctx) => {
  const m = normalizeMobile(s);
  if (!m) ctx.addIssue({ code: 'custom', message: 'Invalid Indian mobile number' });
  return m ?? '';
});
const reg = z.string().min(4).max(15).transform(normalizeReg).refine((s) => /^[A-Z0-9]{4,15}$/.test(s), 'Invalid registration number');
const money = z.union([z.number(), z.string()]).transform((v) => Number(v)).refine((n) => Number.isFinite(n) && n >= 0 && n < 1e7, 'Invalid amount');
const password = z.string().min(8).max(100);

const vehicleSchema = z.object({ registrationNumber: reg, make: z.string().max(50).optional(), model: z.string().max(50).optional(), vehicleType: z.string().max(30).optional() });
const subscriptionSchema = z.object({
  packageId: z.number().int().positive(), negotiatedPrice: money, complimentaryAllowance: z.number().int().min(0).max(31).default(0),
  startDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
});
const customerCreate = z.object({
  name: z.string().trim().min(1).max(100), mobile, alternativeMobile: mobile.optional(),
  societyId: z.number().int().positive().optional(), buildingNumber: z.string().trim().max(20).optional(), flatNumber: z.string().trim().max(20).optional(),
  address: z.string().max(300).optional(),
  vehicles: z.array(vehicleSchema).max(10).default([]),
  subscription: subscriptionSchema.optional(),
  preferredLanguage: z.enum(['EN', 'HI', 'MR']).default('EN'),
});
const customerUpdate = z.object({
  name: z.string().trim().min(1).max(100), mobile, alternativeMobile: mobile.nullable(),
  societyId: z.number().int().positive().nullable(), buildingNumber: z.string().trim().max(20).nullable(), flatNumber: z.string().trim().max(20).nullable(),
  address: z.string().max(300).nullable(), status: z.enum(['ACTIVE', 'INACTIVE']), preferredLanguage: z.enum(['EN', 'HI', 'MR']),
  whatsappOptIn: z.boolean(), reminderEnabled: z.boolean(),
}).partial();

export function adminRoutes() {
  const r = Router();
  r.use(auth('ADMIN'));
  numericId(r);

  // ---- societies
  r.get('/societies', requirePermission('customers'), wrap(async (_q, res) => {
    res.json({ societies: (await pool.query('SELECT society_id AS "societyId", society_name AS name, address, location, status FROM societies ORDER BY society_name')).rows });
  }));
  r.post('/societies', requirePermission('customers'), wrap(async (req, res) => {
    const b = parse(z.object({ name: z.string().trim().min(1).max(100), address: z.string().max(300).optional(), location: z.string().max(100).optional() }), req.body);
    const out = await tx(async (c) => {
      const { rows } = await c.query('INSERT INTO societies(society_name,address,location) VALUES($1,$2,$3) RETURNING society_id', [b.name, b.address ?? null, b.location ?? null]);
      await audit(c, req.principal!.id, 'CREATE', 'society', rows[0].society_id, null, b);
      return rows[0];
    });
    res.status(201).json({ societyId: out.society_id });
  }));

  // ---- customers
  r.post('/customers', requirePermission('customers'), wrap(async (req, res) => {
    const b = parse(customerCreate, req.body);
    if ((b.flatNumber || b.buildingNumber) && !b.societyId) throw badRequest('societyId is required when a flat is given');
    const out = await tx(async (c) => {
      const cu = await c.query(
        `INSERT INTO customers(customer_name,mobile_number,alternative_mobile_number,society_id,building_number,flat_number,address)
         VALUES($1,$2,$3,$4,$5,$6,$7) RETURNING customer_id`,
        [b.name, b.mobile, b.alternativeMobile ?? null, b.societyId ?? null, b.buildingNumber ?? null, b.flatNumber ?? null, b.address ?? null]);
      const id = cu.rows[0].customer_id as number;
      for (const v of b.vehicles) {
        await c.query('INSERT INTO vehicles(customer_id,registration_number,make,model,vehicle_type) VALUES($1,$2,$3,$4,$5)', [id, v.registrationNumber, v.make ?? null, v.model ?? null, v.vehicleType ?? null]);
      }
      if (b.subscription) {
        const s = b.subscription;
        await c.query(`INSERT INTO customer_subscriptions(customer_id,package_id,negotiated_price,complimentary_allowance,start_date) VALUES($1,$2,$3,$4,$5)`,
          [id, s.packageId, s.negotiatedPrice, s.complimentaryAllowance, s.startDate]);
      }
      await c.query('INSERT INTO customer_reminder_preferences(customer_id,preferred_language) VALUES($1,$2)', [id, b.preferredLanguage]);
      await audit(c, req.principal!.id, 'CREATE', 'customer', id, null, b);
      return id;
    });
    res.status(201).json({ customerId: out });
  }));

  r.get('/customers/:id', requirePermission('customers'), wrap(async (req, res) => {
    const id = Number(req.params.id);
    const c = await pool.query(
      `SELECT c.*, s.society_name, p.preferred_language, p.whatsapp_opt_in, p.reminder_enabled
         FROM customers c LEFT JOIN societies s USING (society_id) LEFT JOIN customer_reminder_preferences p USING (customer_id) WHERE c.customer_id=$1`, [id]);
    if (!c.rows[0]) throw notFound('Customer not found');
    const v = await pool.query('SELECT vehicle_id AS "vehicleId", registration_number AS "registrationNumber", make, model, vehicle_type AS "vehicleType", status FROM vehicles WHERE customer_id=$1 ORDER BY vehicle_id', [id]);
    const s = await pool.query(`SELECT subscription_id AS "subscriptionId", package_id AS "packageId", negotiated_price AS "negotiatedPrice", complimentary_allowance AS "complimentaryAllowance", start_date::text AS "startDate", status FROM customer_subscriptions WHERE customer_id=$1 ORDER BY subscription_id DESC`, [id]);
    const x = c.rows[0];
    res.json({ customerId: x.customer_id, name: x.customer_name, mobile: x.mobile_number, alternativeMobile: x.alternative_mobile_number, societyId: x.society_id, society: x.society_name,
      buildingNumber: x.building_number, flatNumber: x.flat_number, address: x.address, status: x.status,
      preferredLanguage: x.preferred_language, whatsappOptIn: x.whatsapp_opt_in, reminderEnabled: x.reminder_enabled, vehicles: v.rows, subscriptions: s.rows });
  }));

  r.put('/customers/:id', requirePermission('customers'), wrap(async (req, res) => {
    const id = Number(req.params.id);
    const b = parse(customerUpdate, req.body);
    await tx(async (c) => {
      const cur = await c.query('SELECT * FROM customers WHERE customer_id=$1 FOR UPDATE', [id]);
      if (!cur.rows[0]) throw notFound('Customer not found');
      const o = cur.rows[0];
      const next = {
        customer_name: b.name ?? o.customer_name, mobile_number: b.mobile ?? o.mobile_number,
        alternative_mobile_number: b.alternativeMobile === undefined ? o.alternative_mobile_number : b.alternativeMobile,
        society_id: b.societyId === undefined ? o.society_id : b.societyId,
        building_number: b.buildingNumber === undefined ? o.building_number : b.buildingNumber,
        flat_number: b.flatNumber === undefined ? o.flat_number : b.flatNumber,
        address: b.address === undefined ? o.address : b.address, status: b.status ?? o.status,
      };
      await c.query(
        `UPDATE customers SET customer_name=$2,mobile_number=$3,alternative_mobile_number=$4,society_id=$5,building_number=$6,flat_number=$7,address=$8,status=$9 WHERE customer_id=$1`,
        [id, next.customer_name, next.mobile_number, next.alternative_mobile_number, next.society_id, next.building_number, next.flat_number, next.address, next.status]);
      if (b.preferredLanguage !== undefined || b.whatsappOptIn !== undefined || b.reminderEnabled !== undefined) {
        await c.query(
          `INSERT INTO customer_reminder_preferences(customer_id,preferred_language,whatsapp_opt_in,reminder_enabled) VALUES($1,COALESCE($2,'EN'),COALESCE($3,true),COALESCE($4,true))
           ON CONFLICT (customer_id) DO UPDATE SET preferred_language=COALESCE($2,customer_reminder_preferences.preferred_language),
             whatsapp_opt_in=COALESCE($3,customer_reminder_preferences.whatsapp_opt_in), reminder_enabled=COALESCE($4,customer_reminder_preferences.reminder_enabled)`,
          [id, b.preferredLanguage ?? null, b.whatsappOptIn ?? null, b.reminderEnabled ?? null]);
      }
      await audit(c, req.principal!.id, 'UPDATE', 'customer', id, o, { ...next, ...b });
    });
    res.json({ ok: true });
  }));

  r.post('/customers/:id/vehicles', requirePermission('customers'), wrap(async (req, res) => {
    const id = Number(req.params.id);
    const v = parse(vehicleSchema, req.body);
    const out = await tx(async (c) => {
      if (!(await c.query('SELECT 1 FROM customers WHERE customer_id=$1', [id])).rows[0]) throw notFound('Customer not found');
      const { rows } = await c.query('INSERT INTO vehicles(customer_id,registration_number,make,model,vehicle_type) VALUES($1,$2,$3,$4,$5) RETURNING vehicle_id', [id, v.registrationNumber, v.make ?? null, v.model ?? null, v.vehicleType ?? null]);
      await audit(c, req.principal!.id, 'CREATE', 'vehicle', rows[0].vehicle_id, null, { customerId: id, ...v });
      return rows[0].vehicle_id;
    });
    res.status(201).json({ vehicleId: out });
  }));

  // ---- employees
  r.get('/employees', requirePermission('employees'), wrap(async (_q, res) => {
    res.json({ employees: (await pool.query('SELECT employee_id AS "employeeId", name, mobile_number AS mobile, account_status AS status, created_at AS "createdAt" FROM employees ORDER BY employee_id')).rows });
  }));
  r.post('/employees', requirePermission('employees'), wrap(async (req, res) => {
    const b = parse(z.object({ name: z.string().trim().min(1).max(100), mobile, password }), req.body);
    const out = await tx(async (c) => {
      const { rows } = await c.query('INSERT INTO employees(name,mobile_number,password_hash) VALUES($1,$2,$3) RETURNING employee_id', [b.name, b.mobile, await hashPassword(b.password)]);
      await audit(c, req.principal!.id, 'CREATE', 'employee', rows[0].employee_id, null, { name: b.name, mobile: b.mobile });
      return rows[0].employee_id;
    });
    res.status(201).json({ employeeId: out });
  }));
  r.put('/employees/:id', requirePermission('employees'), wrap(async (req, res) => {
    const id = Number(req.params.id);
    const b = parse(z.object({ name: z.string().trim().min(1).max(100), status: z.enum(['ACTIVE', 'INACTIVE']), newPassword: password }).partial(), req.body);
    await tx(async (c) => {
      const cur = await c.query('SELECT name, account_status FROM employees WHERE employee_id=$1 FOR UPDATE', [id]);
      if (!cur.rows[0]) throw notFound('Employee not found');
      await c.query('UPDATE employees SET name=COALESCE($2,name), account_status=COALESCE($3,account_status), password_hash=COALESCE($4,password_hash) WHERE employee_id=$1',
        [id, b.name ?? null, b.status ?? null, b.newPassword ? await hashPassword(b.newPassword) : null]);
      if (b.status === 'INACTIVE' || b.newPassword) await c.query(`UPDATE auth_sessions SET revoked_at=now() WHERE user_kind='EMPLOYEE' AND user_id=$1 AND revoked_at IS NULL`, [id]);
      await audit(c, req.principal!.id, 'UPDATE', 'employee', id, cur.rows[0], { name: b.name, status: b.status, passwordChanged: !!b.newPassword });
    });
    res.json({ ok: true });
  }));

  r.get('/packages', requirePermission('customers'), wrap(async (_q, res) => {
    res.json({ packages: (await pool.query('SELECT package_id AS "packageId", package_name AS name, monthly_price AS "monthlyPrice", complimentary_services AS "complimentaryServices", status FROM packages ORDER BY package_id')).rows });
  }));
  return r;
}
