import type { ClientSession, Types } from 'mongoose';
import { SessionModel, type SessionDocument } from '../models/index.js';
import { generateOpaqueToken, hashToken } from './tokens.js';

// Stored User-Agent strings are truncated; they are for the user's own session list only.
const USER_AGENT_MAX_LENGTH = 512;

export interface ClientInfo {
  ipAddress: string | null;
  userAgent: string | null;
}

export interface IssuedSession {
  session: SessionDocument;
  refreshToken: string;
}

export async function issueSession(params: {
  userId: Types.ObjectId;
  /** A new login passes a fresh family; a refresh passes the existing one. */
  familyId: string;
  expiresAt: Date;
  absoluteExpiresAt: Date;
  client: ClientInfo;
}): Promise<IssuedSession> {
  const refreshToken = generateOpaqueToken();
  const session = await SessionModel.create({
    userId: params.userId,
    tokenHash: hashToken(refreshToken),
    familyId: params.familyId,
    expiresAt: params.expiresAt,
    absoluteExpiresAt: params.absoluteExpiresAt,
    ipAddress: params.client.ipAddress,
    userAgent: params.client.userAgent?.slice(0, USER_AGENT_MAX_LENGTH) ?? null,
  });
  return { session, refreshToken };
}

/**
 * Atomically marks a live session as used. Returns false if it was already revoked, which
 * happens when two requests present the same refresh token (treated as reuse).
 */
export async function consumeSession(sessionId: Types.ObjectId, now: Date): Promise<boolean> {
  const result = await SessionModel.updateOne(
    { _id: sessionId, revokedAt: null },
    { $set: { revokedAt: now } },
  ).exec();
  return result.modifiedCount === 1;
}

/**
 * Revokes every live session a user has, across all devices: used when their role changes (so
 * the new role takes effect at once) and, from Phase 6, when they are blocked.
 */
export async function revokeUserSessions(
  userId: Types.ObjectId,
  now: Date,
  session?: ClientSession,
): Promise<void> {
  await SessionModel.updateMany({ userId, revokedAt: null }, { $set: { revokedAt: now } })
    .session(session ?? null)
    .exec();
}

/** Revokes every live session in a rotation family (reuse detection, logout). */
export async function revokeFamily(familyId: string, now: Date): Promise<void> {
  await SessionModel.updateMany({ familyId, revokedAt: null }, { $set: { revokedAt: now } }).exec();
}
