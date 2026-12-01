import type { RequestHandler } from 'express';
import { HttpError } from '../lib/httpError.js';
import type { UserRole } from '../models/index.js';
import { getAuthContext } from './requireAuth.js';

/**
 * SRS-06: role-based access, enforced on the API. Mount after requireAuth. The role comes from
 * the access token; changing a role revokes the user's sessions, so it is never stale for long.
 */
export function requireRole(...allowed: UserRole[]): RequestHandler {
  return (_req, res, next) => {
    if (!allowed.includes(getAuthContext(res).role)) {
      throw new HttpError(403, 'FORBIDDEN', 'You do not have permission to do this.');
    }
    next();
  };
}
