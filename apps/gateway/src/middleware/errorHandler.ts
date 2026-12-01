import type { ErrorResponse } from '@counselflow/shared';
import type { ErrorRequestHandler, RequestHandler } from 'express';
import type { Logger } from 'pino';
import { HttpError } from '../lib/httpError.js';

export const notFoundHandler: RequestHandler = (_req, _res, next) => {
  next(new HttpError(404, 'NOT_FOUND', 'Route not found'));
};

// Errors raised by express.json() carry a `type` from the body-parser library.
function isBodyParserError(err: unknown): err is { type: string; status: number } {
  return (
    typeof err === 'object' &&
    err !== null &&
    'type' in err &&
    typeof err.type === 'string' &&
    'status' in err &&
    typeof err.status === 'number'
  );
}

function toHttpError(err: unknown): HttpError | null {
  if (err instanceof HttpError) return err;
  if (isBodyParserError(err)) {
    if (err.type === 'entity.parse.failed') {
      return new HttpError(400, 'VALIDATION_ERROR', 'Request body is not valid JSON');
    }
    if (err.type === 'entity.too.large') {
      return new HttpError(413, 'PAYLOAD_TOO_LARGE', 'Request body is too large');
    }
  }
  return null;
}

export function createErrorHandler(logger: Logger): ErrorRequestHandler {
  return (err: unknown, _req, res, _next) => {
    const httpError = toHttpError(err);
    if (httpError) {
      const body: ErrorResponse = {
        error: {
          code: httpError.code,
          message: httpError.message,
          ...(httpError.details ? { details: httpError.details } : {}),
        },
      };
      res.status(httpError.status).json(body);
      return;
    }
    logger.error({ err }, 'Unhandled error');
    // Never leak internals to clients; details stay in the server log.
    res.status(500).json({ error: { code: 'INTERNAL_ERROR', message: 'Internal server error' } });
  };
}
