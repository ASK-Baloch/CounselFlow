import cors from 'cors';
import type { RequestHandler } from 'express';
import { rateLimit } from 'express-rate-limit';
import helmet from 'helmet';
import { HttpError } from '../lib/httpError.js';

export function securityHeaders(): RequestHandler {
  return helmet();
}

export function corsPolicy(webOrigin: string): RequestHandler {
  // Only the configured frontend may call the API with credentials (the refresh cookie).
  return cors({ origin: webOrigin, credentials: true });
}

export function apiRateLimit(windowMs: number, limit: number): RequestHandler {
  return rateLimit({
    windowMs,
    limit,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    handler: (_req, _res, next) => {
      next(new HttpError(429, 'RATE_LIMITED', 'Too many requests. Please try again later.'));
    },
  });
}
