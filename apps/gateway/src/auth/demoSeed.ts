import mongoose from 'mongoose';
import { UserModel, WorkspaceModel } from '../models/index.js';
import { findUserByEmailForAuth } from './authLookups.js';
import { hashPassword, passwordViolations } from './passwords.js';

export const DEMO_WORKSPACE_NAME = 'CounselFlow Demo';
export const DEMO_FULL_NAME = 'Demo Administrator';
export const DEFAULT_DEMO_EMAIL = 'demo@counselflow.local';

export type DemoSeedResult = 'created' | 'already-exists';

/**
 * ADR-007 decision 19: creates a demo workspace and its admin so the app can be demonstrated
 * without the old fake login. Idempotent: if the email already exists nothing is changed (the
 * existing password is never overwritten). The password must meet the same rules as any other
 * (C11) and is supplied by the caller; this function never logs or returns it.
 */
export async function seedDemoAccount(params: {
  email: string;
  password: string;
  bcryptCost: number;
}): Promise<DemoSeedResult> {
  const email = params.email.trim().toLowerCase();
  if (await findUserByEmailForAuth(email)) return 'already-exists';

  const violations = passwordViolations(params.password, email);
  if (violations.length > 0) {
    throw new Error(
      `SEED_DEMO_PASSWORD does not meet the password rules: ${violations.map((v) => v.message).join(' ')}`,
    );
  }
  const passwordHash = await hashPassword(params.password, params.bcryptCost);

  const dbSession = await mongoose.startSession();
  try {
    await dbSession.withTransaction(async () => {
      const [workspace] = await WorkspaceModel.create([{ firmName: DEMO_WORKSPACE_NAME }], {
        session: dbSession,
      });
      if (!workspace) throw new Error('Demo workspace was not created');
      await UserModel.create(
        [
          {
            workspaceId: workspace._id,
            fullName: DEMO_FULL_NAME,
            email,
            passwordHash,
            role: 'admin',
          },
        ],
        { session: dbSession },
      );
    });
  } finally {
    await dbSession.endSession();
  }
  return 'created';
}
