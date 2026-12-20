import { Router } from 'express';
import { z } from 'zod';
import { audit } from '../audit.js';
import { auth, requirePermission } from '../auth/middleware.js';
import { istToday } from '../billing.js';
import { pool, tx } from '../db.js';
import {
  claimNext, confirmSent, formatAmount, generateQueue, getSettings, markOpened, PLACEHOLDERS, queueSummary, renderTemplate, skipOrFail, unknownPlaceholders,
} from '../reminders.js';
import { badRequest, conflict, notFound, parse, wrap } from '../util/errors.js';
import { toCsv } from '../util/csv.js';
import { numericId } from '../util/params.js';

const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine((s) => !Number.isNaN(Date.parse(s)), 'Invalid date');
const LANGS = ['EN', 'HI', 'MR'] as const;
const TONES = ['FORMAL', 'FRIENDLY', 'POLITE_FOLLOWUP', 'SHORT', 'MONTHLY_PACKAGE', 'PENDING_BALANCE', 'CONVERSATIONAL'] as const;
const templateText = z.string().trim().min(10).max(800).superRefine((s, ctx) => {
  const bad = unknownPlaceholders(s);
  if (bad.length) ctx.addIssue({ code: 'custom', message: `Unknown placeholder(s): ${bad.join(', ')}` });
});

export function reminderRoutes() {
  const r = Router();
  r.use(auth('ADMIN'), requirePermission('reminders'));
  numericId(r);

  r.get('/queue', wrap(async (req, res) => {
    const d = parse(date.optional(), req.query.date) ?? istToday();
    const { rows } = await pool.query(
      `SELECT r.reminder_id, r.status, r.outstanding_amount, cu.customer_name, cu.flat_number, cu.building_number, s.society_name, a.name AS claimed_by_name
         FROM whatsapp_reminder_logs r JOIN customers cu USING (customer_id) LEFT JOIN societies s ON s.society_id=cu.society_id LEFT JOIN admin_users a ON a.admin_id=r.claimed_by
        WHERE r.queue_date=$1 ORDER BY r.reminder_id LIMIT 1000`, [d]);
    res.json({ summary: await queueSummary(d), items: rows.map((x) => ({ reminderId: x.reminder_id, status: x.status, name: x.customer_name, society: x.society_name, building: x.building_number, flat: x.flat_number, outstanding: x.outstanding_amount, claimedBy: x.claimed_by_name })) });
  }));

  r.post('/claim', wrap(async (req, res) => {
    const out = await claimNext(req.principal!.id);
    if (!out) return void res.status(204).end();
    res.json({ ...out, progress: await queueSummary() });
  }));
  r.post('/:id/opened', wrap(async (req, res) => res.json(await markOpened(req.principal!.id, Number(req.params.id)))));
  r.post('/:id/confirm-sent', wrap(async (req, res) => {
    const b = parse(z.object({ messageText: z.string().trim().min(1).max(1500).optional() }), req.body ?? {});
    res.json(await confirmSent(req.principal!.id, Number(req.params.id), b.messageText));
  }));
  r.post('/:id/skip', wrap(async (req, res) => {
    const b = parse(z.object({ reason: z.string().trim().max(200).optional() }), req.body ?? {});
    res.json(await skipOrFail(req.principal!.id, Number(req.params.id), 'SKIPPED', b.reason));
  }));
  r.post('/:id/fail', wrap(async (req, res) => {
    const b = parse(z.object({ reason: z.string().trim().max(200).optional() }), req.body ?? {});
    res.json(await skipOrFail(req.principal!.id, Number(req.params.id), 'FAILED', b.reason));
  }));

  // "Run now": same idempotent generation as the 10 AM job.
  r.post('/run', wrap(async (req, res) => {
    const out = await generateQueue(istToday(), true);
    await audit(pool, req.principal!.id, 'RUN', 'reminder_queue', out.date, null, out);
    res.json({ ...out, summary: await queueSummary(out.date) });
  }));

  r.get('/history', wrap(async (req, res) => {
    const f = parse(z.object({ customerId: z.coerce.number().int().positive().optional(), from: date.optional(), to: date.optional(), limit: z.coerce.number().int().min(1).max(500).default(100) }), req.query);
    const { rows } = await pool.query(
      `SELECT r.reminder_id, r.queue_date, r.status, r.outstanding_amount, r.template_id, r.message_text, r.opened_at, r.admin_confirmed_sent_at, r.skip_reason, cu.customer_name, a.name AS processed_by
         FROM whatsapp_reminder_logs r JOIN customers cu USING (customer_id) LEFT JOIN admin_users a ON a.admin_id=r.processed_by
        WHERE ($1::bigint IS NULL OR r.customer_id=$1) AND ($2::date IS NULL OR r.queue_date>=$2) AND ($3::date IS NULL OR r.queue_date<=$3)
        ORDER BY r.queue_date DESC, r.reminder_id DESC LIMIT $4`, [f.customerId ?? null, f.from ?? null, f.to ?? null, f.limit]);
    res.json({ items: rows.map((x) => ({ reminderId: x.reminder_id, queueDate: x.queue_date, status: x.status, outstanding: x.outstanding_amount, templateId: x.template_id, message: x.message_text, openedAt: x.opened_at, confirmedSentAt: x.admin_confirmed_sent_at, reason: x.skip_reason, customer: x.customer_name, processedBy: x.processed_by })) });
  }));

  // Customer reminder preferences: pause / resume / language / opt-out.
  r.put('/preferences/:id', wrap(async (req, res) => {
    const id = Number(req.params.id);
    const b = parse(z.object({ pausedUntil: date.nullable().optional(), language: z.enum(LANGS).optional(), whatsappOptIn: z.boolean().optional(), reminderEnabled: z.boolean().optional() }), req.body);
    await tx(async (c) => {
      if (!(await c.query('SELECT 1 FROM customers WHERE customer_id=$1', [id])).rowCount) throw notFound('Customer not found');
      const prev = (await c.query('SELECT * FROM customer_reminder_preferences WHERE customer_id=$1', [id])).rows[0] ?? null;
      await c.query(
        `INSERT INTO customer_reminder_preferences(customer_id, preferred_language, whatsapp_opt_in, reminder_enabled, paused_until)
         VALUES ($1, COALESCE($2,'EN'), COALESCE($3,true), COALESCE($4,true), $5)
         ON CONFLICT (customer_id) DO UPDATE SET
           preferred_language = COALESCE($2, customer_reminder_preferences.preferred_language),
           whatsapp_opt_in = COALESCE($3, customer_reminder_preferences.whatsapp_opt_in),
           reminder_enabled = COALESCE($4, customer_reminder_preferences.reminder_enabled),
           paused_until = CASE WHEN $6 THEN $5 ELSE customer_reminder_preferences.paused_until END`,
        [id, b.language ?? null, b.whatsappOptIn ?? null, b.reminderEnabled ?? null, b.pausedUntil ?? null, b.pausedUntil !== undefined]);
      await audit(c, req.principal!.id, 'UPDATE', 'reminder_preferences', id, prev, b);
    });
    res.json({ ok: true });
  }));
  return r;
}

/** Mounted at /api/admin */
export function reminderAdminRoutes() {
  const r = Router();
  r.use(auth('ADMIN'));
  numericId(r);
  const perm = requirePermission('reminders');

  r.get('/reminder-templates', perm, wrap(async (req, res) => {
    const f = parse(z.object({ language: z.enum(LANGS).optional(), tone: z.enum(TONES).optional(), active: z.enum(['true', 'false']).optional() }), req.query);
    const { rows } = await pool.query(
      `SELECT template_id, language, tone, message, active_status FROM reminder_templates
        WHERE ($1::text IS NULL OR language=$1) AND ($2::text IS NULL OR tone=$2) AND ($3::boolean IS NULL OR active_status=$3) ORDER BY template_id`, [f.language ?? null, f.tone ?? null, f.active ?? null]);
    res.json({ count: rows.length, templates: rows.map((x) => ({ templateId: x.template_id, language: x.language, tone: x.tone, message: x.message, active: x.active_status })) });
  }));

  r.get('/reminder-templates/export', perm, wrap(async (_req, res) => {
    const { rows } = await pool.query('SELECT template_id, language, tone, active_status, message FROM reminder_templates ORDER BY template_id');
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="reminder-templates.csv"');
    res.send(toCsv(['ID', 'Language', 'Tone', 'Active', 'Message'], rows.map((x) => [x.template_id, x.language, x.tone, x.active_status ? 'YES' : 'NO', x.message])));
  }));

  r.post('/reminder-templates', perm, wrap(async (req, res) => {
    const b = parse(z.object({ language: z.enum(LANGS), tone: z.enum(TONES), message: templateText }), req.body);
    const out = await tx(async (c) => {
      if ((await c.query('SELECT 1 FROM reminder_templates WHERE message=$1', [b.message])).rowCount) throw conflict('This template text already exists', 'DUPLICATE_TEMPLATE');
      const { rows } = await c.query('INSERT INTO reminder_templates(language,tone,message) VALUES ($1,$2,$3) RETURNING template_id', [b.language, b.tone, b.message]);
      await audit(c, req.principal!.id, 'CREATE', 'reminder_template', rows[0].template_id, null, b);
      return rows[0];
    });
    res.status(201).json({ templateId: out.template_id });
  }));

  r.put('/reminder-templates/:id', perm, wrap(async (req, res) => {
    const id = Number(req.params.id);
    const b = parse(z.object({ message: templateText.optional(), tone: z.enum(TONES).optional(), active: z.boolean().optional() }), req.body);
    await tx(async (c) => {
      const prev = (await c.query('SELECT * FROM reminder_templates WHERE template_id=$1 FOR UPDATE', [id])).rows[0];
      if (!prev) throw notFound('Template not found');
      if (b.message && b.message !== prev.message && (await c.query('SELECT 1 FROM reminder_templates WHERE message=$1', [b.message])).rowCount) throw conflict('This template text already exists', 'DUPLICATE_TEMPLATE');
      if (b.active === false) {
        const others = (await c.query('SELECT count(*)::int n FROM reminder_templates WHERE language=$1 AND active_status AND template_id<>$2', [prev.language, id])).rows[0].n;
        if (others === 0 && prev.language === 'EN') throw conflict('Keep at least one active English template (it is the fallback)', 'LAST_TEMPLATE');
      }
      await c.query('UPDATE reminder_templates SET message=COALESCE($2,message), tone=COALESCE($3,tone), active_status=COALESCE($4,active_status) WHERE template_id=$1', [id, b.message ?? null, b.tone ?? null, b.active ?? null]);
      await audit(c, req.principal!.id, 'UPDATE', 'reminder_template', id, { message: prev.message, tone: prev.tone, active: prev.active_status }, b);
    });
    res.json({ ok: true });
  }));

  r.post('/reminder-templates/:id/preview', perm, wrap(async (req, res) => {
    const t = (await pool.query('SELECT message FROM reminder_templates WHERE template_id=$1', [Number(req.params.id)])).rows[0];
    if (!t) throw notFound('Template not found');
    const s = await getSettings();
    res.json({ preview: renderTemplate(t.message, { customer_name: 'Sample Customer', society_name: 'Sample Society', flat_number: 'B1-101', package_name: 'Basic', outstanding_amount: formatAmount(700), business_name: s.businessName }), placeholders: PLACEHOLDERS });
  }));

  r.get('/reminder-settings', perm, wrap(async (_req, res) => res.json(await getSettings())));
  r.put('/reminder-settings', perm, wrap(async (req, res) => {
    const b = parse(z.object({
      enabled: z.boolean().optional(), time: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/).optional(),
      businessName: z.string().trim().min(2).max(80).optional(), minOutstanding: z.union([z.number(), z.string()]).transform(Number).refine((n) => n >= 0.01 && n < 1e6).optional(),
    }), req.body);
    if (b.businessName && /[{}]/.test(b.businessName)) throw badRequest('Invalid business name');
    const prev = await getSettings();
    await pool.query(
      `UPDATE reminder_settings SET enabled=COALESCE($1,enabled), scheduled_time=COALESCE($2::time,scheduled_time), business_name=COALESCE($3,business_name), min_outstanding=COALESCE($4,min_outstanding) WHERE setting_id=1`,
      [b.enabled ?? null, b.time ?? null, b.businessName ?? null, b.minOutstanding ?? null]);
    await audit(pool, req.principal!.id, 'UPDATE', 'reminder_settings', 1, prev, b);
    res.json(await getSettings());
  }));
  return r;
}
