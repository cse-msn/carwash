import { Router } from 'express';
import { numericId } from '../util/params.js';
import { pool } from '../db.js';
import { auth } from '../auth/middleware.js';
import { notFound, wrap } from '../util/errors.js';
import { escapeLike, maskMobile, normalizeReg } from '../util/normalize.js';

export function customerRoutes() {
  const r = Router();
  r.use(auth('EMPLOYEE', 'ADMIN'));
  numericId(r);

  // GET /api/customers/search?q=202&limit=25
  r.get('/search', wrap(async (req, res) => {
    const raw = String(req.query.q ?? '').trim().slice(0, 60);
    const limit = Math.min(Math.max(Number(req.query.limit) || 25, 1), 50);
    const tokens = raw.split(/[\s,-]+/).filter(Boolean).slice(0, 5);
    if (!tokens.length) return res.json({ results: [] });

    const params: unknown[] = [];
    const conds = tokens.map((t) => {
      params.push(`%${escapeLike(t)}%`);
      const a = `$${params.length}`;
      params.push(`%${escapeLike(normalizeReg(t))}%`);
      const reg = `$${params.length}`;
      return `(c.flat_number ILIKE ${a} OR c.building_number ILIKE ${a} OR s.society_name ILIKE ${a}
        OR c.mobile_number LIKE ${a} OR c.alternative_mobile_number LIKE ${a} OR c.customer_name ILIKE ${a}
        OR EXISTS (SELECT 1 FROM vehicles vv WHERE vv.customer_id=c.customer_id AND vv.status='ACTIVE' AND vv.registration_number LIKE ${reg}))`;
    });
    params.push(raw.toUpperCase());
    const exact = `$${params.length}`;
    params.push(limit);
    const { rows } = await pool.query(
      `SELECT c.customer_id, c.customer_name, s.society_name, c.building_number, c.flat_number, c.mobile_number,
              COALESCE(json_agg(json_build_object('vehicleId', v.vehicle_id, 'reg', v.registration_number) ORDER BY v.vehicle_id)
                       FILTER (WHERE v.vehicle_id IS NOT NULL), '[]') AS vehicles
         FROM customers c
         LEFT JOIN societies s ON s.society_id = c.society_id
         LEFT JOIN vehicles v ON v.customer_id = c.customer_id AND v.status='ACTIVE'
        WHERE c.status='ACTIVE' AND ${conds.join(' AND ')}
        GROUP BY c.customer_id, s.society_name
        ORDER BY (upper(c.flat_number) = ${exact}) DESC, s.society_name, c.building_number, c.flat_number, c.customer_id
        LIMIT $${params.length}`, params);
    res.json({ results: rows.map(toResult) });
  }));

  // GET /api/customers/:id  (no financial data)
  r.get('/:id', wrap(async (req, res) => {
    const { rows } = await pool.query(
      `SELECT c.customer_id, c.customer_name, s.society_name, c.building_number, c.flat_number, c.mobile_number,
              COALESCE(json_agg(json_build_object('vehicleId', v.vehicle_id, 'reg', v.registration_number) ORDER BY v.vehicle_id)
                       FILTER (WHERE v.vehicle_id IS NOT NULL), '[]') AS vehicles
         FROM customers c LEFT JOIN societies s ON s.society_id=c.society_id
         LEFT JOIN vehicles v ON v.customer_id=c.customer_id AND v.status='ACTIVE'
        WHERE c.customer_id=$1 AND c.status='ACTIVE' GROUP BY c.customer_id, s.society_name`, [req.params.id]);
    if (!rows[0]) throw notFound('Customer not found');
    // Full WhatsApp number is only given on the single-customer call (needed to open the chat), never in search results.
    res.json({ ...toResult(rows[0]), whatsappNumber: `91${rows[0].mobile_number}` });
  }));
  return r;
}

function toResult(r: any) {
  return {
    customerId: r.customer_id, name: r.customer_name, society: r.society_name, building: r.building_number,
    flat: r.flat_number, vehicles: r.vehicles, maskedMobile: maskMobile(r.mobile_number),
  };
}
