import bcrypt from 'bcrypt';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { DEMO_WORKSPACE_NAME, seedDemoAccount } from '../src/auth/demoSeed.js';
import { UserModel, WorkspaceModel } from '../src/models/index.js';
import {
  TEST_DB_STARTUP_TIMEOUT_MS,
  UNSCOPED,
  clearTestDatabase,
  startTestDatabase,
  stopTestDatabase,
} from './testDatabase.js';

// Fake test-only passwords; never real credentials.
const PASSWORD = 'violet-anchor-meadow-1987'; // gitleaks:allow
const OTHER_PASSWORD = 'copper-lantern-orchard-2031'; // gitleaks:allow
const EMAIL = 'demo@counselflow.local';

beforeAll(startTestDatabase, TEST_DB_STARTUP_TIMEOUT_MS);
afterAll(stopTestDatabase);
beforeEach(clearTestDatabase);

describe('seedDemoAccount (ADR-007 decision 19)', { timeout: 30_000 }, () => {
  it('creates the demo workspace and an admin whose password works', async () => {
    expect(await seedDemoAccount({ email: EMAIL, password: PASSWORD, bcryptCost: 12 })).toBe(
      'created',
    );
    const user = await UserModel.findOne({ email: EMAIL })
      .setOptions(UNSCOPED)
      .select('+passwordHash');
    expect(user?.role).toBe('admin');
    expect(await bcrypt.compare(PASSWORD, user?.passwordHash ?? '')).toBe(true);
    const workspace = await WorkspaceModel.findById(user?.workspaceId);
    expect(workspace?.firmName).toBe(DEMO_WORKSPACE_NAME);
  });

  it('is idempotent and never overwrites an existing password', async () => {
    await seedDemoAccount({ email: EMAIL, password: PASSWORD, bcryptCost: 12 });
    expect(await seedDemoAccount({ email: EMAIL, password: OTHER_PASSWORD, bcryptCost: 12 })).toBe(
      'already-exists',
    );
    expect(await WorkspaceModel.countDocuments()).toBe(1);
    const user = await UserModel.findOne({ email: EMAIL })
      .setOptions(UNSCOPED)
      .select('+passwordHash');
    expect(await bcrypt.compare(PASSWORD, user?.passwordHash ?? '')).toBe(true);
  });

  it('refuses a password that breaks the rules, and creates nothing', async () => {
    await expect(
      seedDemoAccount({ email: EMAIL, password: 'too-short', bcryptCost: 12 }),
    ).rejects.toThrow(/SEED_DEMO_PASSWORD does not meet the password rules/);
    expect(await WorkspaceModel.countDocuments()).toBe(0);
  });

  it('never includes the password in an error message', async () => {
    const secret = 'short-secret';
    const err = await seedDemoAccount({ email: EMAIL, password: secret, bcryptCost: 12 }).catch(
      (e: unknown) => e,
    );
    expect(err instanceof Error ? err.message : '').not.toContain(secret);
  });
});
