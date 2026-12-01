import type { Types } from 'mongoose';
import { UserModel } from '../models/index.js';
import { AUTH_LOOKUP_OPTIONS } from './authLookups.js';

export interface LockoutPolicy {
  maxFailedAttempts: number;
  lockoutMs: number;
}

// These updates run during login, before a workspace scope exists; each targets one user by its
// unique _id (deviation C13), so they carry the auth-lookup option.

/**
 * Resolution C4: counts a failed login; on reaching the limit, locks the account and resets the
 * counter so the user gets a fresh set of attempts once the lock expires.
 */
export async function recordFailedLogin(
  userId: Types.ObjectId,
  now: Date,
  policy: LockoutPolicy,
): Promise<void> {
  const updated = await UserModel.findOneAndUpdate(
    { _id: userId },
    { $inc: { failedLoginCount: 1 } },
    { returnDocument: 'after' },
  )
    .setOptions(AUTH_LOOKUP_OPTIONS)
    .exec();
  if (updated && updated.failedLoginCount >= policy.maxFailedAttempts) {
    await UserModel.updateOne(
      { _id: userId },
      {
        $set: { lockedUntil: new Date(now.getTime() + policy.lockoutMs), failedLoginCount: 0 },
      },
    )
      .setOptions(AUTH_LOOKUP_OPTIONS)
      .exec();
  }
}

export async function recordSuccessfulLogin(userId: Types.ObjectId, now: Date): Promise<void> {
  await UserModel.updateOne(
    { _id: userId },
    { $set: { failedLoginCount: 0, lockedUntil: null, lastLoginAt: now } },
  )
    .setOptions(AUTH_LOOKUP_OPTIONS)
    .exec();
}
