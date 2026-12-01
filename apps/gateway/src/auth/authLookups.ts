/**
 * Deviation C13: the ONLY unscoped (not filtered by workspaceId) data access in the gateway.
 *
 * Before login, refresh or a password reset the request has no workspace yet; these lookups are
 * what establish it. Each one is by a unique key, so it returns at most one record and cannot
 * list data across tenants. ESLint (`no-restricted-imports`) forbids importing this file from
 * anywhere outside `src/auth/`. Every other data access must go through workspace-scoped
 * functions.
 */
import type { QueryOptions, Types } from 'mongoose';
import { UNSCOPED_AUTH_LOOKUP_OPTION } from '../db/workspaceScopedPlugin.js';
import {
  PasswordResetTokenModel,
  SessionModel,
  UserModel,
  type PasswordResetTokenDocument,
  type SessionDocument,
  type UserDocument,
} from '../models/index.js';

type Id = Types.ObjectId | string;

/**
 * The only way past the workspace-scope plugin (src/db/workspaceScopedPlugin.ts). Auth code
 * passes it on its unique-key user queries; nothing outside src/auth can import it (C13).
 */
export const AUTH_LOOKUP_OPTIONS: QueryOptions = { [UNSCOPED_AUTH_LOOKUP_OPTION]: true };

/** Login (UC-02): unique key users.email. Includes passwordHash for verification. */
export function findUserByEmailForAuth(email: string): Promise<UserDocument | null> {
  return UserModel.findOne({ email })
    .setOptions(AUTH_LOOKUP_OPTIONS)
    .select('+passwordHash')
    .exec();
}

/** Refresh: the user behind a verified session, by unique key users._id. */
export function findUserByIdForAuth(userId: Id): Promise<UserDocument | null> {
  return UserModel.findById(userId).setOptions(AUTH_LOOKUP_OPTIONS).exec();
}

/** Refresh: the session for a presented refresh token, by unique key sessions.tokenHash. */
export function findSessionByTokenHash(tokenHash: string): Promise<SessionDocument | null> {
  return SessionModel.findOne({ tokenHash }).exec();
}

/** Password reset (UC-04): the token for a presented link, by password_reset_tokens.tokenHash. */
export function findResetTokenByHash(
  tokenHash: string,
): Promise<PasswordResetTokenDocument | null> {
  return PasswordResetTokenModel.findOne({ tokenHash }).exec();
}

/** requireAuth (C9): the session named by a verified access token's `sid`, by sessions._id. */
export function findSessionByIdForAuth(sessionId: Id): Promise<SessionDocument | null> {
  return SessionModel.findById(sessionId).exec();
}
