import cors from 'cors';
import type { Request, RequestHandler } from 'express';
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

export interface TieredRateLimitOptions {
  windowMs: number;
  /** SRS §3.4: per client IP, for requests without a valid access token. */
  perIpLimit: number;
  /** Deviation C29: per user, for requests that carry a valid access token. */
  perUserLimit: number;
  /** The user id of a valid bearer token, or null (no token, or an invalid or expired one). */
  identifyUser: (req: Request) => Promise<string | null>;
}

const USER_KEY = 'rateLimitUserId';

/**
 * Deviation C29: two tiers. A request without a valid access token keeps the SRS §3.4 limit per IP,
 * which is what stops brute force; the auth routes add their stricter credential limit on top.
 * A request with a valid token is counted per user against a higher limit, so a signed-in user
 * watching a long ingestion (status polling) is not locked out. Whether the login is still live is
 * checked later by requireAuth; this tier only needs a token the gateway signed.
 */
export function tieredRateLimit(options: TieredRateLimitOptions): RequestHandler {
  const perIp = apiRateLimit(options.windowMs, options.perIpLimit);
  const perUser = rateLimit({
    windowMs: options.windowMs,
    limit: options.perUserLimit,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    keyGenerator: (_req, res) => `user:${String(res.locals[USER_KEY])}`,
    handler: (_req, _res, next) => {
      next(new HttpError(429, 'RATE_LIMITED', 'Too many requests. Please try again later.'));
    },
  });
  return async (req, res, next) => {
    const userId = await options.identifyUser(req);
    if (userId === null) {
      await perIp(req, res, next);
      return;
    }
    res.locals[USER_KEY] = userId;
    await perUser(req, res, next);
  };
}
