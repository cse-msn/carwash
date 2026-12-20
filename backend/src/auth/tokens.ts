import jwt from 'jsonwebtoken';
import { config } from '../config.js';
import { pool } from '../db.js';
import { randomToken, sha256 } from './passwords.js';
import { unauthorized } from '../util/errors.js';

export type Kind = 'EMPLOYEE' | 'ADMIN';
export interface Principal {
  kind: Kind;
  id: number;
  name: string;
  role?: 'SUPER_ADMIN' | 'ADMIN';
  permissions?: Record<string, boolean>;
}
const AUD: Record<Kind, string> = { EMPLOYEE: 'carwash-employee', ADMIN: 'carwash-admin' };

export function signAccess(p: Principal): string {
  return jwt.sign({ name: p.name, role: p.role }, config.jwtSecret, {
    algorithm: 'HS256', subject: String(p.id), audience: AUD[p.kind], expiresIn: config.accessTokenTtlSec,
  });
}
export function verifyAccess(token: string, kind: Kind): { id: number; name: string; role?: string } {
  try {
    const p = jwt.verify(token, config.jwtSecret, { algorithms: ['HS256'], audience: AUD[kind] }) as jwt.JwtPayload;
    return { id: Number(p.sub), name: String(p.name), role: p.role };
  } catch {
    throw unauthorized('Invalid or expired token');
  }
}

export async function createSession(kind: Kind, userId: number, device?: string) {
  const refreshToken = randomToken();
  const days = kind === 'EMPLOYEE' ? config.employeeSessionDays : config.adminSessionDays;
  await pool.query(
    `INSERT INTO auth_sessions(user_kind,user_id,refresh_hash,device_info,expires_at)
     VALUES($1,$2,$3,$4, now() + ($5 || ' days')::interval)`,
    [kind, userId, sha256(refreshToken), device?.slice(0, 200) ?? null, String(days)],
  );
  return refreshToken;
}

/** Rotating refresh: old token is revoked atomically; reuse of a revoked token fails. */
export async function rotateSession(refreshToken: string, device?: string) {
  const { rows } = await pool.query(
    `UPDATE auth_sessions SET revoked_at = now()
      WHERE refresh_hash = $1 AND revoked_at IS NULL AND expires_at > now()
      RETURNING user_kind, user_id`, [sha256(refreshToken)]);
  if (!rows[0]) throw unauthorized('Session expired');
  return { kind: rows[0].user_kind as Kind, userId: rows[0].user_id as number, refreshToken: await createSession(rows[0].user_kind, rows[0].user_id, device) };
}
export async function revokeSession(refreshToken: string) {
  await pool.query('UPDATE auth_sessions SET revoked_at = now() WHERE refresh_hash=$1 AND revoked_at IS NULL', [sha256(refreshToken)]);
}

/** Customer-website token: separate audience, short TTL, subject = customer id. */
export function signCustomer(customerId: number): string {
  return jwt.sign({}, config.jwtSecret, { algorithm: 'HS256', subject: String(customerId), audience: 'carwash-customer', expiresIn: config.customerTokenTtlSec });
}
export function verifyCustomer(token: string): number {
  try {
    const p = jwt.verify(token, config.jwtSecret, { algorithms: ['HS256'], audience: 'carwash-customer' }) as jwt.JwtPayload;
    return Number(p.sub);
  } catch { throw unauthorized('Invalid or expired token'); }
}
