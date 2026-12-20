import type { NextFunction, Request, Response } from 'express';
import { pool } from '../db.js';
import { forbidden, unauthorized } from '../util/errors.js';
import { verifyAccess, type Kind, type Principal } from './tokens.js';

declare module 'express-serve-static-core' {
  interface Request { principal?: Principal }
}

/** Authenticates as one of the given kinds. Re-checks the account is still ACTIVE on every call. */
export function auth(...kinds: Kind[]) {
  return async (req: Request, _res: Response, next: NextFunction) => {
    try {
      const h = req.headers.authorization;
      if (!h?.startsWith('Bearer ')) throw unauthorized();
      const token = h.slice(7);
      let lastErr: unknown;
      for (const kind of kinds) {
        try {
          const t = verifyAccess(token, kind);
          const table = kind === 'EMPLOYEE' ? 'employees' : 'admin_users';
          const idCol = kind === 'EMPLOYEE' ? 'employee_id' : 'admin_id';
          const extra = kind === 'ADMIN' ? ', role, permissions' : '';
          const { rows } = await pool.query(`SELECT name, account_status${extra} FROM ${table} WHERE ${idCol}=$1`, [t.id]);
          if (!rows[0] || rows[0].account_status !== 'ACTIVE') throw unauthorized('Account disabled');
          req.principal = { kind, id: t.id, name: rows[0].name, role: rows[0].role, permissions: rows[0].permissions };
          return next();
        } catch (e) { lastErr = e; }
      }
      throw lastErr ?? unauthorized();
    } catch (e) { next(e); }
  };
}

/** SUPER_ADMIN passes; other admins need permissions[key] === true. */
export function requirePermission(key: string) {
  return (req: Request, _res: Response, next: NextFunction) => {
    const p = req.principal;
    if (p?.kind === 'ADMIN' && (p.role === 'SUPER_ADMIN' || p.permissions?.[key] === true)) return next();
    next(forbidden(`Missing permission: ${key}`));
  };
}
