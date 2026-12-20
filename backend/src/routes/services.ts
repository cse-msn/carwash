import crypto from 'node:crypto';
import { Router } from 'express';
import multer from 'multer';
import sharp from 'sharp';
import { z } from 'zod';
import { config } from '../config.js';
import { pool, tx } from '../db.js';
import { auth } from '../auth/middleware.js';
import type { Storage } from '../storage/index.js';
import { conflict, forbidden, HttpError, notFound, parse, wrap } from '../util/errors.js';

const createSchema = z.object({
  idempotencyKey: z.string().min(8).max(80).regex(/^[A-Za-z0-9_-]+$/),
  vehicleId: z.number().int().positive(),
  serviceType: z.enum(['DAILY_CLEANING']).default('DAILY_CLEANING'),
  clientCapturedAt: z.string().datetime().optional(),
  gps: z.object({ lat: z.number().min(-90).max(90), lng: z.number().min(-180).max(180) }).optional(),
});

const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: config.maxUploadBytes, files: 1 } });

export function serviceRoutes(storage: Storage) {
  const r = Router();
  r.use(auth('EMPLOYEE'));

  // POST /api/services — idempotent on idempotencyKey
  r.post('/', wrap(async (req, res) => {
    const b = parse(createSchema, req.body);
    const emp = req.principal!.id;
    const result = await tx(async (c) => {
      const v = await c.query(
        `SELECT v.vehicle_id, v.customer_id, cu.society_id FROM vehicles v JOIN customers cu USING (customer_id)
          WHERE v.vehicle_id=$1 AND v.status='ACTIVE' AND cu.status='ACTIVE'`, [b.vehicleId]);
      if (!v.rows[0]) throw notFound('Vehicle not found');
      const ins = await c.query(
        `INSERT INTO service_records(customer_id,vehicle_id,employee_id,society_id,service_type,society_or_store,client_captured_at,gps_latitude,gps_longitude,idempotency_key)
         VALUES($1,$2,$3,$4,$5,'SOCIETY',$6,$7,$8,$9)
         ON CONFLICT (idempotency_key) DO NOTHING
         RETURNING service_id, service_timestamp`,
        [v.rows[0].customer_id, b.vehicleId, emp, v.rows[0].society_id, b.serviceType, b.clientCapturedAt ?? null, b.gps?.lat ?? null, b.gps?.lng ?? null, b.idempotencyKey]);
      if (ins.rows[0]) return { created: true, row: ins.rows[0], vehicleId: b.vehicleId, customerId: v.rows[0].customer_id };
      const ex = await c.query('SELECT service_id, service_timestamp, employee_id, vehicle_id, customer_id FROM service_records WHERE idempotency_key=$1', [b.idempotencyKey]);
      if (ex.rows[0].employee_id !== emp || ex.rows[0].vehicle_id !== b.vehicleId) throw conflict('Idempotency key already used for a different record', 'IDEMPOTENCY_KEY_REUSED');
      return { created: false, row: ex.rows[0], vehicleId: b.vehicleId, customerId: ex.rows[0].customer_id };
    });
    // soft duplicate warning: another cleaning for this vehicle on the same IST calendar day
    const dup = await pool.query(
      `SELECT count(*)::int n FROM service_records
        WHERE vehicle_id=$1 AND service_type='DAILY_CLEANING' AND service_id <> $2
          AND (service_timestamp AT TIME ZONE 'Asia/Kolkata')::date = ($3::timestamptz AT TIME ZONE 'Asia/Kolkata')::date`,
      [result.vehicleId, result.row.service_id, result.row.service_timestamp]);
    res.status(result.created ? 201 : 200).json({
      serviceId: result.row.service_id, serviceTimestamp: result.row.service_timestamp,
      vehicleId: result.vehicleId, customerId: result.customerId, alreadyCleanedToday: dup.rows[0].n > 0,
    });
  }));

  // POST /api/services/:id/photos — multipart "file", header Idempotency-Key
  r.post('/:id/photos', upload.single('file'), wrap(async (req, res) => {
    const serviceId = parse(z.string().uuid(), req.params.id);
    const idem = parse(z.string().min(8).max(80).regex(/^[A-Za-z0-9_-]+$/), req.header('Idempotency-Key'));
    if (!req.file) throw new HttpError(400, 'VALIDATION_FAILED', 'Photo file is required (field "file")');

    const svc = await pool.query('SELECT employee_id, service_timestamp FROM service_records WHERE service_id=$1', [serviceId]);
    if (!svc.rows[0]) throw notFound('Service record not found');
    if (svc.rows[0].employee_id !== req.principal!.id) throw forbidden('Not your service record');
    if (Date.now() - new Date(svc.rows[0].service_timestamp).getTime() > 3 * 86400_000) throw new HttpError(400, 'TOO_OLD', 'Photos can only be added within 3 days of the service');

    const existing = await pool.query('SELECT photo_id FROM service_photos WHERE service_id=$1 AND idempotency_key=$2', [serviceId, idem]);
    if (existing.rows[0]) return res.status(200).json({ photoId: existing.rows[0].photo_id, duplicate: true });

    // Validate it really is an image, strip metadata (re-encode), make thumbnail.
    let main: Buffer, thumb: Buffer;
    try {
      const img = sharp(req.file.buffer, { failOn: 'error', limitInputPixels: 80_000_000 }).rotate();
      main = await img.clone().resize({ width: 1600, height: 1600, fit: 'inside', withoutEnlargement: true }).jpeg({ quality: 75 }).toBuffer();
      thumb = await img.clone().resize({ width: 320, height: 320, fit: 'inside' }).jpeg({ quality: 65 }).toBuffer();
    } catch {
      throw new HttpError(400, 'INVALID_IMAGE', 'File is not a valid image');
    }

    const id = crypto.randomUUID();
    const d = new Date();
    const prefix = `${d.getUTCFullYear()}/${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
    const key = `photos/${prefix}/${id}.jpg`, thumbKey = `thumbs/${prefix}/${id}.jpg`;
    await storage.put(key, main, 'image/jpeg');
    await storage.put(thumbKey, thumb, 'image/jpeg');
    try {
      const out = await tx(async (c) => {
        await c.query('SELECT 1 FROM service_records WHERE service_id=$1 FOR UPDATE', [serviceId]); // serialise photo count check
        const n = await c.query('SELECT count(*)::int n FROM service_photos WHERE service_id=$1', [serviceId]);
        if (n.rows[0].n >= config.maxPhotosPerService) throw new HttpError(400, 'TOO_MANY_PHOTOS', `At most ${config.maxPhotosPerService} photos per service`);
        return c.query(
          `INSERT INTO service_photos(photo_id,service_id,storage_key,thumbnail_storage_key,original_filename,uploaded_at,deletion_due_at,file_size,idempotency_key)
           VALUES($1,$2,$3,$4,$5, now(), now() + ((SELECT value #>> '{}' FROM app_settings WHERE key='photo_retention_days') || ' days')::interval, $6, $7)
           ON CONFLICT (service_id, idempotency_key) WHERE idempotency_key IS NOT NULL DO NOTHING
           RETURNING photo_id, deletion_due_at`,
          [id, serviceId, key, thumbKey, (req.file!.originalname ?? '').slice(0, 120), main.length, idem]);
      });
      if (!out.rows[0]) { // lost a race with an identical retry
        await Promise.all([storage.delete(key), storage.delete(thumbKey)]);
        const ex = await pool.query('SELECT photo_id FROM service_photos WHERE service_id=$1 AND idempotency_key=$2', [serviceId, idem]);
        return res.status(200).json({ photoId: ex.rows[0].photo_id, duplicate: true });
      }
      res.status(201).json({ photoId: id, deletionDueAt: out.rows[0].deletion_due_at });
    } catch (e) {
      await Promise.allSettled([storage.delete(key), storage.delete(thumbKey)]); // no orphan files
      throw e;
    }
  }));
  return r;
}
