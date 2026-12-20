import { Router } from 'express';
import { z } from 'zod';
import { auth, requirePermission } from '../auth/middleware.js';
import { audit } from '../audit.js';
import { pool } from '../db.js';
import { runPhotoCleanup, storageStats } from '../photos.js';
import type { Storage } from '../storage/index.js';
import { conflict, notFound, parse, wrap } from '../util/errors.js';

export function photoAdminRoutes(storage: Storage) {
  const r = Router();
  r.use(auth('ADMIN'));

  r.get('/storage', requirePermission('storage'), wrap(async (_req, res) => { res.json(await storageStats()); }));

  r.post('/photos/cleanup', requirePermission('storage'), wrap(async (req, res) => {
    const out = await runPhotoCleanup(storage, { adminId: req.principal!.id, trigger: 'MANUAL' });
    await audit(pool, req.principal!.id, 'RUN', 'photo_cleanup', null, null, out);
    res.json(out);
  }));

  const uuid = z.string().uuid();
  r.post('/photos/:id/hold', requirePermission('storage'), wrap(async (req, res) => {
    const id = parse(uuid, req.params.id);
    const { reason } = parse(z.object({ reason: z.string().trim().min(3).max(300) }), req.body);
    const { rows } = await pool.query(
      `UPDATE service_photos SET retention_hold=true, hold_reason=$2, hold_set_by=$3, hold_set_at=now()
        WHERE photo_id=$1 AND deletion_status<>'DELETED' RETURNING photo_id`, [id, reason, req.principal!.id]);
    if (!rows[0]) {
      const ex = await pool.query('SELECT 1 FROM service_photos WHERE photo_id=$1', [id]);
      if (!ex.rows[0]) throw notFound('Photo not found');
      throw conflict('Photo is already deleted and cannot be held');
    }
    await audit(pool, req.principal!.id, 'HOLD', 'photo', id, null, { reason });
    res.json({ photoId: id, retentionHold: true });
  }));

  r.delete('/photos/:id/hold', requirePermission('storage'), wrap(async (req, res) => {
    const id = parse(uuid, req.params.id);
    const { rows } = await pool.query(
      `UPDATE service_photos SET retention_hold=false, hold_reason=NULL, hold_set_by=NULL, hold_set_at=NULL
        WHERE photo_id=$1 AND retention_hold RETURNING photo_id`, [id]);
    if (!rows[0]) throw notFound('No hold on this photo');
    await audit(pool, req.principal!.id, 'RELEASE_HOLD', 'photo', id, null, null);
    res.json({ photoId: id, retentionHold: false });
  }));
  return r;
}
