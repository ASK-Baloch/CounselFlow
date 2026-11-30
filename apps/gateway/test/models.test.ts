import { Types } from 'mongoose';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  PasswordResetTokenModel,
  SessionModel,
  UserModel,
  WorkspaceModel,
} from '../src/models/index.js';
import {
  TEST_DB_STARTUP_TIMEOUT_MS,
  clearTestDatabase,
  startTestDatabase,
  UNSCOPED,
  stopTestDatabase,
} from './testDatabase.js';

const DUPLICATE_KEY_ERROR = 11000;
const THIRTY_MINUTES_MS = 30 * 60 * 1000;

beforeAll(startTestDatabase, TEST_DB_STARTUP_TIMEOUT_MS);
afterAll(stopTestDatabase);
beforeEach(clearTestDatabase);

async function createWorkspace() {
  return WorkspaceModel.create({ firmName: 'Khan & Co' });
}

async function createUser(overrides: Record<string, unknown> = {}) {
  const workspace = await createWorkspace();
  return UserModel.create({
    workspaceId: workspace._id,
    fullName: 'Ahmed Khan',
    email: 'ahmed@khanco.example',
    passwordHash: '$2b$12$abcdefghijklmnopqrstuv',
    ...overrides,
  });
}

describe('WorkspaceModel', () => {
  it('applies Chapter 3 defaults and timestamps', async () => {
    const ws = await createWorkspace();
    expect(ws.subscriptionTier).toBe('free');
    expect(ws.isActive).toBe(true);
    expect(ws.createdAt).toBeInstanceOf(Date);
    expect(ws.updatedAt).toBeInstanceOf(Date);
  });

  it('requires firmName and trims it', async () => {
    await expect(WorkspaceModel.create({})).rejects.toThrow(/firmName/);
    const ws = await WorkspaceModel.create({ firmName: '  Khan & Co  ' });
    expect(ws.firmName).toBe('Khan & Co');
  });

  it('has no slug field (resolution C8)', () => {
    expect(WorkspaceModel.schema.path('slug')).toBeUndefined();
  });
});

describe('UserModel', () => {
  it('applies defaults: standard role, active status, zero failed logins', async () => {
    const user = await createUser();
    expect(user.role).toBe('standard');
    expect(user.status).toBe('active');
    expect(user.failedLoginCount).toBe(0);
    expect(user.lockedUntil).toBeNull();
    expect(user.lastLoginAt).toBeNull();
  });

  it('stores email trimmed and lowercased', async () => {
    const user = await createUser({ email: '  Ahmed@KhanCo.Example ' });
    expect(user.email).toBe('ahmed@khanco.example');
  });

  it('rejects a duplicate email, including a case variant', async () => {
    await createUser();
    const err = await createUser({ email: 'AHMED@khanco.example' }).catch((e: unknown) => e);
    expect(err).toMatchObject({ code: DUPLICATE_KEY_ERROR });
  });

  it('only accepts the SRS-06 roles (resolution C1)', async () => {
    await expect(createUser({ role: 'owner' })).rejects.toThrow(/role/);
    const admin = await createUser({ role: 'admin', email: 'admin@khanco.example' });
    expect(admin.role).toBe('admin');
  });

  it('only accepts active or blocked status (resolution C5)', async () => {
    await expect(createUser({ status: 'deleted' })).rejects.toThrow(/status/);
  });

  it('requires workspaceId, fullName, email and passwordHash', async () => {
    const err = await UserModel.create({}).catch((e: unknown) => e);
    const message = err instanceof Error ? err.message : '';
    for (const field of ['workspaceId', 'fullName', 'email', 'passwordHash']) {
      expect(message).toContain(field);
    }
  });

  it('never returns passwordHash unless explicitly selected', async () => {
    const created = await createUser();
    const plain = await UserModel.findById(created._id).setOptions(UNSCOPED);
    expect(plain?.passwordHash).toBeUndefined();

    const withHash = await UserModel.findById(created._id)
      .setOptions(UNSCOPED)
      .select('+passwordHash');
    expect(withHash?.passwordHash).toBeDefined();
  });

  it('never serialises passwordHash to JSON, even when selected', async () => {
    const created = await createUser();
    const withHash = await UserModel.findById(created._id)
      .setOptions(UNSCOPED)
      .select('+passwordHash');
    expect(JSON.stringify(withHash)).not.toContain('passwordHash');
  });
});

describe('SessionModel', () => {
  it('rejects a duplicate tokenHash', async () => {
    const user = await createUser();
    const base = {
      userId: user._id,
      familyId: 'family-1',
      expiresAt: new Date(Date.now() + THIRTY_MINUTES_MS),
      absoluteExpiresAt: new Date(Date.now() + THIRTY_MINUTES_MS),
    };
    await SessionModel.create({ ...base, tokenHash: 'hash-a' });
    const err = await SessionModel.create({ ...base, tokenHash: 'hash-a' }).catch(
      (e: unknown) => e,
    );
    expect(err).toMatchObject({ code: DUPLICATE_KEY_ERROR });
  });

  it('defaults revokedAt, ipAddress and userAgent to null', async () => {
    const session = await SessionModel.create({
      userId: new Types.ObjectId(),
      tokenHash: 'hash-b',
      familyId: 'family-2',
      expiresAt: new Date(Date.now() + THIRTY_MINUTES_MS),
      absoluteExpiresAt: new Date(Date.now() + THIRTY_MINUTES_MS),
    });
    expect(session.revokedAt).toBeNull();
    expect(session.ipAddress).toBeNull();
    expect(session.userAgent).toBeNull();
  });

  it('requires absoluteExpiresAt (ADR-007 decision 3)', async () => {
    const err = await SessionModel.create({
      userId: new Types.ObjectId(),
      tokenHash: 'hash-c',
      familyId: 'family-3',
      expiresAt: new Date(Date.now() + THIRTY_MINUTES_MS),
    }).catch((e: unknown) => e);
    expect(err instanceof Error ? err.message : '').toContain('absoluteExpiresAt');
  });

  it('has no raw token field (deviation C6)', () => {
    expect(SessionModel.schema.path('jwtToken')).toBeUndefined();
  });
});

describe('PasswordResetTokenModel', () => {
  it('defaults isUsed to false and rejects a duplicate tokenHash', async () => {
    const user = await createUser();
    const doc = {
      userId: user._id,
      tokenHash: 'reset-hash',
      expiresAt: new Date(Date.now() + THIRTY_MINUTES_MS),
    };
    const token = await PasswordResetTokenModel.create(doc);
    expect(token.isUsed).toBe(false);
    const err = await PasswordResetTokenModel.create(doc).catch((e: unknown) => e);
    expect(err).toMatchObject({ code: DUPLICATE_KEY_ERROR });
  });

  it('has no raw tokenCode field (deviation C7)', () => {
    expect(PasswordResetTokenModel.schema.path('tokenCode')).toBeUndefined();
  });
});
