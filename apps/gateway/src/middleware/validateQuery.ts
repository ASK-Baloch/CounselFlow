import type { ErrorDetail } from '@counselflow/shared';
import type { RequestHandler, Response } from 'express';
import type { z } from 'zod';
import { HttpError } from '../lib/httpError.js';

/**
 * Validates req.query against a Zod schema at the boundary (CLAUDE.md §6). Express 5 makes
 * req.query read-only, so the parsed value is kept in res.locals and read with getValidQuery.
 */
export function validateQuery(schema: z.ZodType): RequestHandler {
  return (req, res, next) => {
    const result = schema.safeParse(req.query);
    if (!result.success) {
      const details: ErrorDetail[] = result.error.issues.map((issue) => ({
        field: issue.path.join('.') || 'query',
        rule: issue.code,
        message: issue.message,
      }));
      next(new HttpError(400, 'VALIDATION_ERROR', 'Some query parameters are invalid.', details));
      return;
    }
    res.locals.validQuery = result.data;
    next();
  };
}

export function getValidQuery<T>(res: Response): T {
  const value = (res.locals as { validQuery?: T }).validQuery;
  if (value === undefined) throw new Error('getValidQuery called on a route without validateQuery');
  return value;
}
