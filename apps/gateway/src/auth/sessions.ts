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
  /** Carried across rotations so one acceptance covers the whole login (decision 22). */
  disclaimerAcceptedAt: Date | null;
  client: ClientInfo;
}): Promise<IssuedSession> {
  const refreshToken = generateOpaqueToken();
  const session = await SessionModel.create({
    userId: params.userId,
    tokenHash: hashToken(refreshToken),
    familyId: params.familyId,
    expiresAt: params.expiresAt,
    absoluteExpiresAt: params.absoluteExpiresAt,
    disclaimerAcceptedAt: params.disclaimerAcceptedAt,
    ipAddress: params.client.ipAddress,
    userAgent: params.client.userAgent?.slice(0, USER_AGENT_MAX_LENGTH) ?? null,
  });
  return { session, refreshToken };
}

/**
 * Atomically marks a live session's refresh token as used (rotation). Returns false if it was
 * already used or revoked, which happens when two requests present the same token (reuse).
 * This does NOT end the login: access tokens issued from this session stay valid until they
 * expire, so other tabs keep working.
 */
export async function consumeSession(sessionId: Types.ObjectId, now: Date): Promise<boolean> {
  const result = await SessionModel.updateOne(
    { _id: sessionId, revokedAt: null },
    { $set: { revokedAt: now } },
  ).exec();
  return result.modifiedCount === 1;
}

/**
 * Ends every login a user has, across all devices: used when their role changes (so the new role
 * takes effect at once), on password reset and, from Phase 6, when they are blocked.
 */
export async function revokeUserSessions(
  userId: Types.ObjectId,
  now: Date,
  session?: ClientSession,
): Promise<void> {
  await SessionModel.updateMany({ userId, familyRevokedAt: null }, endLogin(now), PIPELINE_UPDATE)
    .session(session ?? null)
    .exec();
}

/** Ends one login (logout, reuse detection): every session in the rotation family. */
export async function revokeFamily(familyId: string, now: Date): Promise<void> {
  await SessionModel.updateMany(
    { familyId, familyRevokedAt: null },
    endLogin(now),
    PIPELINE_UPDATE,
  ).exec();
}

/** SRS §3.7: records the disclaimer acceptance on every session of the login. */
export async function acceptDisclaimer(familyId: string, now: Date): Promise<void> {
  await SessionModel.updateMany(
    { familyId, disclaimerAcceptedAt: null },
    { $set: { disclaimerAcceptedAt: now } },
  ).exec();
}

// Mongoose 9 rejects update pipelines unless the query opts in when it is created.
const PIPELINE_UPDATE = { updatePipeline: true } as const;

// Marks the whole login as ended (familyRevokedAt) and any still-unused refresh token as used,
// keeping the original revokedAt of tokens that were already rotated.
function endLogin(now: Date) {
  return [
    {
      $set: {
        familyRevokedAt: now,
        revokedAt: { $ifNull: ['$revokedAt', now] },
      },
    },
  ];
}
