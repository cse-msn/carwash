import type { NextFunction, Request, RequestHandler, Response } from 'express';
import { ZodError, type ZodSchema } from 'zod';

export class HttpError extends Error {
  constructor(public status: number, public code: string, message: string, public details?: unknown) {
    super(message);
  }
}
export const badRequest = (m: string, d?: unknown) => new HttpError(400, 'VALIDATION_FAILED', m, d);
export const notFound = (m = 'Not found') => new HttpError(404, 'NOT_FOUND', m);
export const forbidden = (m = 'Forbidden') => new HttpError(403, 'FORBIDDEN', m);
export const unauthorized = (m = 'Unauthorized') => new HttpError(401, 'UNAUTHORIZED', m);
export const conflict = (m: string, code = 'CONFLICT') => new HttpError(409, code, m);

export const wrap = (fn: (req: Request, res: Response) => Promise<unknown>): RequestHandler =>
  (req, res, next) => { fn(req, res).catch(next); };

export function parse<T>(schema: ZodSchema<T>, data: unknown): T {
  const r = schema.safeParse(data);
  if (!r.success) throw badRequest('Invalid input', r.error.issues.map((i) => ({ path: i.path.join('.'), message: i.message })));
  return r.data;
}

export function errorHandler(err: unknown, _req: Request, res: Response, _next: NextFunction) {
  if (err instanceof HttpError) {
    return res.status(err.status).json({ error: { code: err.code, message: err.message, details: err.details } });
  }
  if (err instanceof ZodError) {
    return res.status(400).json({ error: { code: 'VALIDATION_FAILED', message: 'Invalid input' } });
  }
  const e = err as { code?: string; constraint?: string; type?: string };
  if (e?.type === 'entity.parse.failed') return res.status(400).json({ error: { code: 'VALIDATION_FAILED', message: 'Malformed JSON body' } });
  if (e?.type === 'entity.too.large') return res.status(413).json({ error: { code: 'TOO_LARGE', message: 'Request too large' } });
  if (e?.code === '23505') return res.status(409).json({ error: { code: 'DUPLICATE', message: 'Record already exists', details: e.constraint } });
  if (e?.code === '23503') return res.status(400).json({ error: { code: 'INVALID_REFERENCE', message: 'Referenced record does not exist' } });
  if (e?.code === '23514') return res.status(400).json({ error: { code: 'VALIDATION_FAILED', message: 'Value violates a rule', details: e.constraint } });
  console.error(err); // never leak internals to the client
  res.status(500).json({ error: { code: 'INTERNAL', message: 'Something went wrong' } });
}
