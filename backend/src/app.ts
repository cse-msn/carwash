import cors from 'cors';
import express from 'express';
import helmet from 'helmet';
import { config } from './config.js';
import { pool } from './db.js';
import { LocalStorage, createStorage, verifyLocalSignature, type Storage } from './storage/index.js';
import { adminRoutes } from './routes/admin.js';
import { authRoutes } from './routes/auth.js';
import { customerRoutes } from './routes/customers.js';
import { historyRoutes } from './routes/history.js';
import { financeAdminRoutes, paymentRoutes } from './routes/payments.js';
import { photoAdminRoutes } from './routes/photos.js';
import { publicRoutes } from './routes/public.js';
import { reminderAdminRoutes, reminderRoutes } from './routes/reminders.js';
import { serviceRoutes } from './routes/services.js';
import { errorHandler } from './util/errors.js';

export function createApp(storage: Storage = createStorage(), opts: { loginLimit?: number; publicIpLimit?: number } = {}) {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', 1); // behind Cloudflare/reverse proxy so rate limits see client IPs
  app.use(helmet());
  app.use(cors({ origin: config.corsOrigins, credentials: false }));
  app.use(express.json({ limit: '100kb' }));

  app.get('/healthz', async (_req, res) => {
    try { await pool.query('SELECT 1'); res.json({ ok: true }); } catch { res.status(503).json({ ok: false }); }
  });

  // Local-driver file access: only with a valid, unexpired HMAC signature
  if (storage instanceof LocalStorage) {
    app.get('/files/*key', async (req, res) => {
      const key = (req.params as any).key.join('/') as string;
      if (!verifyLocalSignature(key, Number(req.query.exp), String(req.query.sig ?? ''))) return res.status(403).end();
      const data = await storage.read(key);
      if (!data) return res.status(404).end();
      res.set({ 'Content-Type': 'image/jpeg', 'Cache-Control': 'private, max-age=300', 'X-Content-Type-Options': 'nosniff' }).send(data);
    });
  }

  app.use('/api/public', publicRoutes(storage, { ipLimit: opts.publicIpLimit }));
  app.use('/api/auth', authRoutes(opts.loginLimit));
  app.use('/api/customers', customerRoutes());
  app.use('/api/vehicles', historyRoutes(storage));
  app.use('/api/services', serviceRoutes(storage));
  app.use('/api/admin', adminRoutes());
  app.use('/api/admin', financeAdminRoutes());
  app.use('/api/payments', paymentRoutes());
  app.use('/api/admin', reminderAdminRoutes());
  app.use('/api/admin', photoAdminRoutes(storage));
  app.use('/api/reminders', reminderRoutes());
  app.use((_req, res) => res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Not found' } }));
  app.use(errorHandler);
  return app;
}
