import { Router } from 'express';
import { numericId } from '../util/params.js';
import { pool } from '../db.js';
import { auth } from '../auth/middleware.js';
import type { Storage } from '../storage/index.js';
import { badRequest, notFound, wrap } from '../util/errors.js';

export const PHOTO_DELETED_MESSAGE = 'Photo unavailable – automatically deleted after 30 days.';

export async function loadHistory(storage: Storage, vehicleId: number, cursor: string | undefined, limit: number) {
  let before: [string, string] | null = null;
  if (cursor) {
    try {
      const [t, id] = Buffer.from(cursor, 'base64url').toString().split('|');
      if (!t || !id || Number.isNaN(Date.parse(t)) || !/^[0-9a-f-]{36}$/i.test(id)) throw new Error();
      before = [t, id];
    } catch { throw badRequest('Invalid cursor'); }
  }
  const { rows } = await pool.query(
    `SELECT sr.service_id, sr.service_timestamp, to_char(sr.service_timestamp AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS ts_cursor, sr.service_type, e.name AS employee_name, v.registration_number,
            COALESCE(json_agg(json_build_object('photoId', p.photo_id, 'status', p.deletion_status, 'key', p.storage_key, 'thumbKey', p.thumbnail_storage_key)
                              ORDER BY p.uploaded_at) FILTER (WHERE p.photo_id IS NOT NULL), '[]') AS photos
       FROM service_records sr
       JOIN employees e USING (employee_id)
       JOIN vehicles v USING (vehicle_id)
       LEFT JOIN service_photos p ON p.service_id = sr.service_id
      WHERE sr.vehicle_id = $1 AND ($2::timestamptz IS NULL OR (sr.service_timestamp, sr.service_id) < ($2::timestamptz, $3::uuid))
      GROUP BY sr.service_id, e.name, v.registration_number
      ORDER BY sr.service_timestamp DESC, sr.service_id DESC
      LIMIT $4`, [vehicleId, before?.[0] ?? null, before?.[1] ?? null, limit + 1]);
  const page = rows.slice(0, limit);
  const items = await Promise.all(page.map(async (r) => ({
    serviceId: r.service_id,
    timestamp: r.service_timestamp,
    employeeName: r.employee_name,
    vehicleRegistration: r.registration_number,
    serviceType: r.service_type,
    photos: await Promise.all((r.photos as any[]).map(async (p) =>
      p.status === 'DELETED'
        ? { photoId: p.photoId, status: 'DELETED', message: PHOTO_DELETED_MESSAGE }
        : { photoId: p.photoId, status: 'ACTIVE', url: await storage.signedUrl(p.key), thumbUrl: p.thumbKey ? await storage.signedUrl(p.thumbKey) : undefined })),
  })));
  const last = page[page.length - 1];
  const nextCursor = rows.length > limit && last ? Buffer.from(`${last.ts_cursor}|${last.service_id}`).toString('base64url') : null;
  return { items, nextCursor };
}

export function historyRoutes(storage: Storage) {
  const r = Router();
  r.use(auth('EMPLOYEE', 'ADMIN'));
  numericId(r);
  r.get('/:id/history', wrap(async (req, res) => {
    const id = Number(req.params.id);
    const ok = await pool.query(`SELECT 1 FROM vehicles WHERE vehicle_id=$1`, [id]);
    if (!ok.rows[0]) throw notFound('Vehicle not found');
    const limit = Math.min(Math.max(Number(req.query.limit) || 30, 1), 100);
    res.json(await loadHistory(storage, id, req.query.cursor ? String(req.query.cursor) : undefined, limit));
  }));
  return r;
}
