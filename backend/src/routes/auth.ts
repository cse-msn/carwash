import { Router } from 'express';
import { rateLimit } from 'express-rate-limit';
import { z } from 'zod';
import { pool } from '../db.js';
import { hashPassword, verifyPassword } from '../auth/passwords.js';
import { createSession, revokeSession, rotateSession, signAccess, type Kind } from '../auth/tokens.js';
import { HttpError, parse, wrap } from '../util/errors.js';
import { normalizeMobile } from '../util/normalize.js';

const loginSchema = z.object({ mobile: z.string().min(10).max(20), password: z.string().min(1).max(200), device: z.string().max(200).optional() });
const makeLimiter = (limit: number) => rateLimit({ windowMs: 15 * 60_000, limit, standardHeaders: true, legacyHeaders: false,
  message: { error: { code: 'RATE_LIMITED', message: 'Too many attempts. Try again later.' } } });

export function authRoutes(loginLimit = 20) {
  const r = Router();
  const limiter = makeLimiter(loginLimit);

  const login = (kind: Kind) => wrap(async (req, res) => {
    const body = parse(loginSchema, req.body);
    const mobile = normalizeMobile(body.mobile);
    const invalid = new HttpError(401, 'INVALID_CREDENTIALS', 'Invalid mobile number or password');
    const table = kind === 'EMPLOYEE' ? 'employees' : 'admin_users';
    const idCol = kind === 'EMPLOYEE' ? 'employee_id' : 'admin_id';
    const extra = kind === 'ADMIN' ? ', role, permissions' : '';
    const { rows } = mobile
      ? await pool.query(`SELECT ${idCol} AS id, name, password_hash, account_status${extra} FROM ${table} WHERE mobile_number=$1`, [mobile])
      : { rows: [] as any[] };
    const u = rows[0];
    const ok = await verifyPassword(u?.password_hash, body.password);
    if (!u || !ok || u.account_status !== 'ACTIVE') throw invalid;
    const principal = { kind, id: u.id as number, name: u.name as string, role: u.role, permissions: u.permissions };
    res.json({
      accessToken: signAccess(principal),
      refreshToken: await createSession(kind, u.id, body.device),
      expiresInSec: 900,
      user: kind === 'EMPLOYEE' ? { id: u.id, name: u.name } : { id: u.id, name: u.name, role: u.role, permissions: u.permissions },
    });
  });

  r.post('/employee/login', limiter, login('EMPLOYEE'));
  r.post('/admin/login', limiter, login('ADMIN'));

  r.post('/refresh', limiter, wrap(async (req, res) => {
    const { refreshToken, device } = parse(z.object({ refreshToken: z.string().min(20).max(200), device: z.string().max(200).optional() }), req.body);
    const s = await rotateSession(refreshToken, device);
    const table = s.kind === 'EMPLOYEE' ? 'employees' : 'admin_users';
    const idCol = s.kind === 'EMPLOYEE' ? 'employee_id' : 'admin_id';
    const extra = s.kind === 'ADMIN' ? ', role' : '';
    const { rows } = await pool.query(`SELECT name, account_status${extra} FROM ${table} WHERE ${idCol}=$1`, [s.userId]);
    if (!rows[0] || rows[0].account_status !== 'ACTIVE') { await revokeSession(s.refreshToken); throw new HttpError(401, 'UNAUTHORIZED', 'Account disabled'); }
    res.json({ accessToken: signAccess({ kind: s.kind, id: s.userId, name: rows[0].name, role: rows[0].role }), refreshToken: s.refreshToken, expiresInSec: 900 });
  }));

  r.post('/logout', wrap(async (req, res) => {
    const { refreshToken } = parse(z.object({ refreshToken: z.string().min(20).max(200) }), req.body);
    await revokeSession(refreshToken);
    res.status(204).end();
  }));
  return r;
}
export { hashPassword };
