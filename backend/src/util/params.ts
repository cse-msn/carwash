import type { Router } from 'express';
/** Rejects non-numeric :id before handlers run (Express 5 has no inline regex params). */
export function numericId(r: Router) {
  r.param('id', (_req, _res, next, v) => (/^\d{1,15}$/.test(String(v)) ? next() : next('route')));
}
