import type { UserRole } from '../models/index.js';
import type { RequestHandler, Response } from 'express';
import { HttpError } from '../lib/httpError.js';
import { findSessionByIdForAuth } from './authLookups.js';
import { tokenInvalid, type AccessTokens } from './tokens.js';

export interface AuthContext {
  userId: string;
  workspaceId: string;
  role: UserRole;
  sessionId: string;
  familyId: string;
}

const BEARER_PREFIX = 'Bearer ';

/**
 * SRS §3.4 and resolution C9: requires a valid HS256 access token AND a live session. Checking
 * the session (`sid`) on every request is what makes logout take effect immediately.
 */
export function requireAuth(tokens: AccessTokens, now: () => Date): RequestHandler {
  return async (req, res, next) => {
    const header = req.get('authorization');
    if (!header?.startsWith(BEARER_PREFIX)) {
      throw new HttpError(401, 'UNAUTHORIZED', 'You are not signed in.');
    }
    const claims = await tokens.verify(header.slice(BEARER_PREFIX.length));

    const session = await findSessionByIdForAuth(claims.sid);
    const live =
      session !== null &&
      session.revokedAt === null &&
      session.expiresAt > now() &&
      session.userId.toString() === claims.sub;
    if (!live) throw tokenInvalid();

    const auth: AuthContext = {
      userId: claims.sub,
      workspaceId: claims.wid,
      role: claims.role,
      sessionId: claims.sid,
      familyId: session.familyId,
    };
    res.locals.auth = auth;
    next();
  };
}

/** Reads the context set by requireAuth; throws if a route forgot to mount requireAuth. */
export function getAuthContext(res: Response): AuthContext {
  const auth = (res.locals as { auth?: AuthContext }).auth;
  if (!auth) throw new Error('getAuthContext called on a route without requireAuth');
  return auth;
}
