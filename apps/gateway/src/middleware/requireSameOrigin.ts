import type { RequestHandler } from 'express';
import { HttpError } from '../lib/httpError.js';

/**
 * ADR-007 decision 8: cookie-authenticated endpoints (refresh, logout) reject requests whose
 * Origin header names another site. Browsers always send Origin on cross-site POSTs, so a
 * forged request from another origin is refused even if SameSite were bypassed. Requests
 * without an Origin (non-browser clients) cannot carry a victim's cookie and are allowed.
 */
export function requireSameOrigin(webOrigin: string): RequestHandler {
  return (req, _res, next) => {
    const origin = req.get('origin');
    if (origin !== undefined && origin !== webOrigin) {
      next(new HttpError(403, 'FORBIDDEN', 'Request origin is not allowed.'));
      return;
    }
    next();
  };
}
