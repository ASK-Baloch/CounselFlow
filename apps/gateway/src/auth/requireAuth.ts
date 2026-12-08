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
  disclaimerAccepted: boolean;
}

const BEARER_PREFIX = 'Bearer ';

/**
 * SRS §3.4 and resolution C9: requires a valid HS256 access token AND a login that has not been
 * ended. The token's `sid` names the session that issued it; the check is on that session's
 * familyRevokedAt (set on the whole login by logout, reuse detection, role change or reset), so
 * logout still takes effect immediately, while a refresh in another tab (which only uses up that
 * tab's refresh token) does not invalidate this token.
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
      session.familyRevokedAt === null &&
      session.absoluteExpiresAt > now() &&
      session.userId.toString() === claims.sub;
    if (!live) throw tokenInvalid();

    const auth: AuthContext = {
      userId: claims.sub,
      workspaceId: claims.wid,
      role: claims.role,
      sessionId: claims.sid,
      familyId: session.familyId,
      disclaimerAccepted: session.disclaimerAcceptedAt !== null,
    };
    res.locals.auth = auth;
    next();
  };
}

/**
 * The user id of a valid bearer access token (signature, issuer, audience, expiry), else null.
 * Used only to pick the rate-limit tier (deviation C29); requireAuth still checks the session.
 */
export async function bearerUserId(
  tokens: AccessTokens,
  header: string | undefined,
): Promise<string | null> {
  if (!header?.startsWith(BEARER_PREFIX)) return null;
  try {
    return (await tokens.verify(header.slice(BEARER_PREFIX.length))).sub;
  } catch {
    return null;
  }
}

/** Reads the context set by requireAuth; throws if a route forgot to mount requireAuth. */
export function getAuthContext(res: Response): AuthContext {
  const auth = (res.locals as { auth?: AuthContext }).auth;
  if (!auth) throw new Error('getAuthContext called on a route without requireAuth');
  return auth;
}
