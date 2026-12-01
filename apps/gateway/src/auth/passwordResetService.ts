import {
  FORGOT_PASSWORD_MESSAGE,
  type ForgotPasswordRequest,
  type ForgotPasswordResponse,
  type ResetPasswordRequest,
} from '@counselflow/shared';
import mongoose from 'mongoose';
import type { Logger } from 'pino';
import { HttpError } from '../lib/httpError.js';
import type { Mailer } from '../mail/mailer.js';
import { PasswordResetTokenModel, UserModel } from '../models/index.js';
import { revokeUserSessions } from './sessions.js';
import { findWorkspaceById } from '../workspaces/workspaceRepository.js';
import {
  AUTH_LOOKUP_OPTIONS,
  findResetTokenByHash,
  findUserByEmailForAuth,
  findUserByIdForAuth,
} from './authLookups.js';
import { hashPassword, passwordViolations } from './passwords.js';
import { generateOpaqueToken, hashToken } from './tokens.js';

export interface PasswordResetConfig {
  bcryptCost: number;
  ttlSeconds: number;
  /** The web page that reads the token and shows the new-password form. */
  resetPageUrl: string;
}

// UC-04 alternative 2.
function invalidResetLink(): HttpError {
  return new HttpError(400, 'TOKEN_INVALID', 'This reset link is invalid or has expired.');
}

export class PasswordResetService {
  constructor(
    private readonly config: PasswordResetConfig,
    private readonly mailer: Mailer,
    private readonly logger: Logger,
    private readonly now: () => Date,
  ) {}

  /**
   * UC-04 steps 1–4 / SRS-08. Always answers with the same message whether or not the email is
   * registered (alternative 1). If the email cannot be sent, the new token is removed, earlier
   * links stay valid, and the caller gets "try again later" (alternative 4).
   */
  async requestReset(input: ForgotPasswordRequest): Promise<ForgotPasswordResponse> {
    const reply: ForgotPasswordResponse = { message: FORGOT_PASSWORD_MESSAGE };
    const user = await findUserByEmailForAuth(input.email);
    if (!user || user.status !== 'active') return reply;
    const workspace = await findWorkspaceById(user.workspaceId);
    if (!workspace?.isActive) return reply;

    const now = this.now();
    const rawToken = generateOpaqueToken();
    const expiresAt = new Date(now.getTime() + this.config.ttlSeconds * 1000);
    const token = await PasswordResetTokenModel.create({
      userId: user._id,
      tokenHash: hashToken(rawToken),
      expiresAt,
    });

    try {
      await this.mailer.sendPasswordReset({
        to: user.email,
        fullName: user.fullName,
        // The token travels in the URL fragment, which browsers never send to any server, so it
        // cannot end up in web-server logs or Referer headers.
        resetUrl: `${this.config.resetPageUrl}#token=${rawToken}`,
        expiresAt,
      });
    } catch (err) {
      await PasswordResetTokenModel.deleteOne({ _id: token._id }).exec();
      this.logger.error({ err, userId: user._id.toString() }, 'Password reset email failed');
      throw new HttpError(
        503,
        'SERVICE_UNAVAILABLE',
        'We could not complete this request. Please try again later.',
      );
    }

    // Only once the new link is on its way: retire any earlier unused links for this user.
    await PasswordResetTokenModel.updateMany(
      { userId: user._id, isUsed: false, _id: { $ne: token._id } },
      { $set: { isUsed: true } },
    ).exec();
    return reply;
  }

  /**
   * UC-04 steps 6–8 / SRS-09: validates the link and the new password, then in one transaction
   * uses up the token, saves the new bcrypt hash, clears any login lockout and revokes every
   * session (ADR-007 decision 13), so anyone using the old password is signed out.
   */
  async resetPassword(input: ResetPasswordRequest): Promise<void> {
    const now = this.now();
    const token = await findResetTokenByHash(hashToken(input.token));
    if (!token || token.isUsed || token.expiresAt <= now) throw invalidResetLink();
    const user = await findUserByIdForAuth(token.userId);
    if (!user) throw invalidResetLink();

    // A weak password leaves the link usable so the user can try again (UC-04 alternative 3).
    const violations = passwordViolations(input.password, user.email);
    if (violations.length > 0) {
      throw new HttpError(
        400,
        'VALIDATION_ERROR',
        'The password does not meet the requirements.',
        violations.map((v) => ({ field: 'password', rule: v.rule, message: v.message })),
      );
    }
    const passwordHash = await hashPassword(input.password, this.config.bcryptCost);

    const dbSession = await mongoose.startSession();
    try {
      await dbSession.withTransaction(async () => {
        const consumed = await PasswordResetTokenModel.updateOne(
          { _id: token._id, isUsed: false },
          { $set: { isUsed: true } },
          { session: dbSession },
        ).exec();
        // Another request used this link first.
        if (consumed.modifiedCount !== 1) throw invalidResetLink();

        await UserModel.updateOne(
          { _id: user._id },
          { $set: { passwordHash, failedLoginCount: 0, lockedUntil: null } },
        )
          // No workspace scope exists during a reset; one user by unique _id (C13).
          .setOptions(AUTH_LOOKUP_OPTIONS)
          .session(dbSession)
          .exec();
        // Ends every login, so anyone holding the old password is signed out at once.
        await revokeUserSessions(user._id, now, dbSession);
        await PasswordResetTokenModel.updateMany(
          { userId: user._id, isUsed: false },
          { $set: { isUsed: true } },
          { session: dbSession },
        ).exec();
      });
    } finally {
      await dbSession.endSession();
    }
  }
}
