import type { ErrorDetail } from '@counselflow/shared';
import type { RequestHandler } from 'express';
import type { z } from 'zod';
import { HttpError } from '../lib/httpError.js';

/**
 * Validates req.body against a Zod schema at the boundary (CLAUDE.md §6). On success the parsed,
 * normalised value replaces req.body; on failure every field error is reported.
 */
export function validateBody(schema: z.ZodType): RequestHandler {
  return (req, _res, next) => {
    const result = schema.safeParse(req.body ?? {});
    if (!result.success) {
      const details: ErrorDetail[] = result.error.issues.map((issue) => ({
        field: issue.path.join('.') || 'body',
        rule: issue.code,
        message: issue.message,
      }));
      next(new HttpError(400, 'VALIDATION_ERROR', 'Some fields are invalid.', details));
      return;
    }
    req.body = result.data;
    next();
  };
}
