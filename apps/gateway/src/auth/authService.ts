import { randomUUID } from 'node:crypto';
import type {
  LoginRequest,
  LoginResponse,
  MeResponse,
  RegisterRequest,
  RegisterResponse,
} from '@counselflow/shared';
import mongoose, { Types } from 'mongoose';
import { findUserInWorkspace } from '../users/userRepository.js';
import { getScopedWorkspace } from '../workspaces/workspaceRepository.js';
import type { WorkspaceScope } from '../workspaces/workspaceScope.js';
import { HttpError } from '../lib/httpError.js';
import { UserModel, WorkspaceModel, type UserDocument } from '../models/index.js';
import { findWorkspaceById } from '../workspaces/workspaceRepository.js';
import {
  findSessionByTokenHash,
  findUserByEmailForAuth,
  findUserByIdForAuth,
} from './authLookups.js';
import { recordFailedLogin, recordSuccessfulLogin, type LockoutPolicy } from './loginAttempts.js';
import {
  burnPasswordCheck,
  hashPassword,
  passwordViolations,
  verifyPassword,
} from './passwords.js';
import { toPublicUser, toPublicWorkspace } from './serializers.js';
import type { AuthContext } from './requireAuth.js';
import {
  acceptDisclaimer,
  consumeSession,
  issueSession,
  revokeFamily,
  type ClientInfo,
} from './sessions.js';
import { hashToken, tokenInvalid, type AccessTokens } from './tokens.js';

const DUPLICATE_KEY_ERROR = 11000;

export interface AuthServiceConfig {
  bcryptCost: number;
  refreshTokenTtlSeconds: number;
  sessionAbsoluteTtlSeconds: number;
  lockout: LockoutPolicy;
}

export interface SessionTokens {
  refreshToken: string;
  refreshExpiresAt: Date;
}

// UC-02 / C4: one generic message for wrong email, wrong password and a locked account, so the
// response never reveals which emails are registered. The retry hint applies to everyone.
function invalidCredentials(lockoutMinutes: number): HttpError {
  return new HttpError(
    401,
    'INVALID_CREDENTIALS',
    `Invalid email or password. After repeated failed attempts, sign-in is paused for ${lockoutMinutes} minutes.`,
  );
}

function accountBlocked(): HttpError {
  return new HttpError(
    403,
    'ACCOUNT_BLOCKED',
    'Your account has been deactivated. Please contact your administrator.',
  );
}

function workspaceInactive(): HttpError {
  return new HttpError(
    403,
    'WORKSPACE_INACTIVE',
    "Your organization's workspace has been deactivated. Please contact your administrator.",
  );
}

function isDuplicateEmailError(err: unknown): boolean {
  return (
    typeof err === 'object' &&
    err !== null &&
    'code' in err &&
    err.code === DUPLICATE_KEY_ERROR &&
    'keyPattern' in err &&
    typeof err.keyPattern === 'object' &&
    err.keyPattern !== null &&
    'email' in err.keyPattern
  );
}

export class AuthService {
  constructor(
    private readonly config: AuthServiceConfig,
    private readonly tokens: AccessTokens,
    private readonly now: () => Date,
  ) {}

  /** UC-01 / SRS-03..05: atomically creates the workspace and its first (admin) user. No tokens (C3). */
  async register(input: RegisterRequest): Promise<RegisterResponse> {
    const violations = passwordViolations(input.password, input.email);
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
      // Chapter 3 SD 01: workspace and user are created together or not at all.
      return await dbSession.withTransaction(async () => {
        const [workspace] = await WorkspaceModel.create([{ firmName: input.firmName }], {
          session: dbSession,
        });
        if (!workspace) throw new Error('Workspace was not created');
        const [user] = await UserModel.create(
          [
            {
              workspaceId: workspace._id,
              fullName: input.fullName,
              email: input.email,
              passwordHash,
              role: 'admin',
            },
          ],
          { session: dbSession },
        );
        if (!user) throw new Error('User was not created');
        return { user: toPublicUser(user), workspace: toPublicWorkspace(workspace) };
      });
    } catch (err) {
      if (isDuplicateEmailError(err)) {
        throw new HttpError(409, 'EMAIL_TAKEN', 'An account with this email already exists.');
      }
      throw err;
    } finally {
      await dbSession.endSession();
    }
  }

  /** UC-02 / SRS-01, SRS-02, C4: verifies credentials and status, then opens a session. */
  async login(
    input: LoginRequest,
    client: ClientInfo,
  ): Promise<{ body: LoginResponse; session: SessionTokens }> {
    const now = this.now();
    const lockoutMinutes = Math.round(this.config.lockout.lockoutMs / 60_000);
    const user = await findUserByEmailForAuth(input.email);

    if (!user) {
      await burnPasswordCheck(input.password, this.config.bcryptCost);
      throw invalidCredentials(lockoutMinutes);
    }
    if (user.lockedUntil && user.lockedUntil > now) {
      // Even the correct password is refused while locked, with the same generic response.
      await burnPasswordCheck(input.password, this.config.bcryptCost);
      throw invalidCredentials(lockoutMinutes);
    }
    if (!(await verifyPassword(input.password, user.passwordHash))) {
      await recordFailedLogin(user._id, now, this.config.lockout);
      throw invalidCredentials(lockoutMinutes);
    }
    // Status checks run only after the password is proven, so neither a blocked account nor an
    // inactive workspace is revealed to someone guessing passwords.
    if (user.status === 'blocked') throw accountBlocked();
    const workspace = await findWorkspaceById(user.workspaceId);
    if (!workspace) throw new Error(`Workspace missing for user ${user._id.toString()}`);
    if (!workspace.isActive) throw workspaceInactive();

    await recordSuccessfulLogin(user._id, now);
    user.lastLoginAt = now;

    const { body: tokenBody, session } = await this.openSession(user, client, {
      familyId: randomUUID(),
      absoluteExpiresAt: new Date(now.getTime() + this.config.sessionAbsoluteTtlSeconds * 1000),
      // A new login starts without the disclaimer accepted (SRS §3.7, decision 22).
      disclaimerAcceptedAt: null,
    });
    return {
      body: { ...tokenBody, user: toPublicUser(user), workspace: toPublicWorkspace(workspace) },
      session,
    };
  }

  /** ADR-007 decision 3: rotates the refresh token; reuse of a used token revokes the family. */
  async refresh(
    refreshToken: string | undefined,
    client: ClientInfo,
  ): Promise<{
    body: Pick<LoginResponse, 'accessToken' | 'tokenType' | 'expiresIn'>;
    session: SessionTokens;
  }> {
    if (!refreshToken) throw new HttpError(401, 'UNAUTHORIZED', 'You are not signed in.');
    const now = this.now();

    const current = await findSessionByTokenHash(hashToken(refreshToken));
    if (!current) throw tokenInvalid();
    if (current.revokedAt) {
      // A token that was already rotated or logged out is being replayed: assume theft.
      await revokeFamily(current.familyId, now);
      throw tokenInvalid();
    }
    if (current.expiresAt <= now) throw tokenInvalid();
    if (current.absoluteExpiresAt <= now) {
      // ADR-007 decision 3: 30 days after the original login, the user must log in again.
      await revokeFamily(current.familyId, now);
      throw tokenInvalid();
    }
    if (!(await consumeSession(current._id, now))) {
      // Lost a race with another request using the same token: also treated as reuse.
      await revokeFamily(current.familyId, now);
      throw tokenInvalid();
    }

    const user = await findUserByIdForAuth(current.userId);
    if (!user) {
      await revokeFamily(current.familyId, now);
      throw tokenInvalid();
    }
    if (user.status === 'blocked') {
      await revokeFamily(current.familyId, now);
      throw accountBlocked();
    }
    const workspace = await findWorkspaceById(user.workspaceId);
    if (!workspace?.isActive) {
      await revokeFamily(current.familyId, now);
      throw workspaceInactive();
    }

    return this.openSession(user, client, {
      familyId: current.familyId,
      absoluteExpiresAt: current.absoluteExpiresAt,
      disclaimerAcceptedAt: current.disclaimerAcceptedAt ?? null,
    });
  }

  /** UC-02 step 8: the caller and their workspace, read through the workspace scope. */
  async me(scope: WorkspaceScope, auth: AuthContext): Promise<MeResponse> {
    const [user, workspace] = await Promise.all([
      findUserInWorkspace(scope, new Types.ObjectId(auth.userId)),
      getScopedWorkspace(scope),
    ]);
    // The token is valid but its user or workspace is gone: treat the session as invalid.
    if (!user || !workspace) throw tokenInvalid();
    return {
      user: toPublicUser(user),
      workspace: toPublicWorkspace(workspace),
      session: { disclaimerAccepted: auth.disclaimerAccepted },
    };
  }

  /** SRS §3.7 / decision 22: the user accepted the "not legal advice" notice for this login. */
  async acceptDisclaimer(familyId: string): Promise<void> {
    await acceptDisclaimer(familyId, this.now());
  }

  /**
   * UC-03 / SRS-10 / C9: authenticated by the refresh cookie alone. Revokes the whole session
   * family, so the access token (whose `sid` is in that family) stops working at once.
   * Idempotent: a missing, unknown or already-revoked token is simply a no-op.
   */
  async logout(refreshToken: string | undefined): Promise<void> {
    if (!refreshToken) return;
    const session = await findSessionByTokenHash(hashToken(refreshToken));
    if (session) await revokeFamily(session.familyId, this.now());
  }

  private async openSession(
    user: UserDocument,
    client: ClientInfo,
    family: { familyId: string; absoluteExpiresAt: Date; disclaimerAcceptedAt: Date | null },
  ): Promise<{
    body: Pick<LoginResponse, 'accessToken' | 'tokenType' | 'expiresIn'>;
    session: SessionTokens;
  }> {
    // Sliding 7-day idle timeout, never beyond the family's 30-day absolute cap.
    const slidingExpiry = this.now().getTime() + this.config.refreshTokenTtlSeconds * 1000;
    const refreshExpiresAt = new Date(Math.min(slidingExpiry, family.absoluteExpiresAt.getTime()));
    const { session, refreshToken } = await issueSession({
      userId: user._id,
      familyId: family.familyId,
      expiresAt: refreshExpiresAt,
      absoluteExpiresAt: family.absoluteExpiresAt,
      disclaimerAcceptedAt: family.disclaimerAcceptedAt,
      client,
    });
    const accessToken = await this.tokens.sign({
      sub: user._id.toString(),
      wid: user.workspaceId.toString(),
      role: user.role,
      sid: session._id.toString(),
    });
    return {
      body: { accessToken, tokenType: 'Bearer', expiresIn: this.tokens.expiresInSeconds },
      session: { refreshToken, refreshExpiresAt },
    };
  }
}
