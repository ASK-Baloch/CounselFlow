import { FORGOT_PASSWORD_MESSAGE, errorResponseSchema } from '@counselflow/shared';
import type { Express } from 'express';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { REFRESH_COOKIE_NAME } from '../src/auth/cookies.js';
import { hashToken } from '../src/auth/tokens.js';
import { createLogger } from '../src/lib/logger.js';
import { DisabledMailer } from '../src/mail/disabledMailer.js';
import {
  PasswordResetTokenModel,
  SessionModel,
  UserModel,
  WorkspaceModel,
} from '../src/models/index.js';
import { InMemoryMailer, TEST_WEB_ORIGIN, TestClock, buildTestApp } from './helpers.js';
import {
  TEST_DB_STARTUP_TIMEOUT_MS,
  clearTestDatabase,
  startTestDatabase,
  UNSCOPED,
  stopTestDatabase,
} from './testDatabase.js';

const RESET_TEST_TIMEOUT_MS = 30_000;
const RESET_TTL_SECONDS = 30 * 60;
const EMAIL = 'ahmed@khanco.example';
// Fake test-only passwords; never real credentials.
const OLD_PASSWORD = 'violet-anchor-meadow-1987'; // gitleaks:allow
const NEW_PASSWORD = 'copper-lantern-orchard-2031'; // gitleaks:allow

let clock: TestClock;
let mailer: InMemoryMailer;
let app: Express;

beforeAll(startTestDatabase, TEST_DB_STARTUP_TIMEOUT_MS);
afterAll(stopTestDatabase);
beforeEach(async () => {
  await clearTestDatabase();
  clock = new TestClock();
  mailer = new InMemoryMailer();
  app = buildTestApp({}, () => 'up', clock.now, mailer);
  const res = await request(app)
    .post('/api/v1/auth/register')
    .send({ fullName: 'Ahmed Khan', email: EMAIL, password: OLD_PASSWORD, firmName: 'Khan & Co' });
  expect(res.status).toBe(201);
});

function forgot(email = EMAIL) {
  return request(app).post('/api/v1/auth/forgot-password').send({ email });
}

function reset(token: string, password = NEW_PASSWORD) {
  return request(app).post('/api/v1/auth/reset-password').send({ token, password });
}

function login(password: string) {
  return request(app).post('/api/v1/auth/login').send({ email: EMAIL, password });
}

describe('POST /api/v1/auth/forgot-password (UC-04)', { timeout: RESET_TEST_TIMEOUT_MS }, () => {
  it('sends a reset link and stores only a hash of the token (C7)', async () => {
    const res = await forgot();
    expect(res.status).toBe(202);
    expect(res.body).toEqual({ message: FORGOT_PASSWORD_MESSAGE });

    expect(mailer.sent).toHaveLength(1);
    const sent = mailer.sent[0];
    expect(sent?.to).toBe(EMAIL);
    expect(sent?.fullName).toBe('Ahmed Khan');
    expect(sent?.resetUrl.startsWith(`${TEST_WEB_ORIGIN}/reset-password#token=`)).toBe(true);

    const raw = mailer.lastToken();
    const stored = await PasswordResetTokenModel.findOne();
    expect(stored?.tokenHash).toBe(hashToken(raw));
    expect(JSON.stringify(stored)).not.toContain(raw);
    expect(stored?.isUsed).toBe(false);
    // SRS-08: expires 30 minutes after the request.
    expect(stored?.expiresAt.getTime()).toBe(clock.now().getTime() + RESET_TTL_SECONDS * 1000);
  });

  it('gives the same reply for an unknown email and sends nothing (alternative 1)', async () => {
    const res = await forgot('nobody@khanco.example');
    expect(res.status).toBe(202);
    expect(res.body).toEqual({ message: FORGOT_PASSWORD_MESSAGE });
    expect(mailer.sent).toHaveLength(0);
    expect(await PasswordResetTokenModel.countDocuments()).toBe(0);
  });

  it('keeps the 202 contract when the mail transport is disabled (3j test deployment)', async () => {
    const disabled = buildTestApp(
      { MAIL_TRANSPORT: 'disabled' },
      () => 'up',
      clock.now,
      new DisabledMailer(createLogger('silent')),
    );
    for (const email of [EMAIL, 'nobody@khanco.example']) {
      const res = await request(disabled).post('/api/v1/auth/forgot-password').send({ email });
      expect(res.status).toBe(202);
      expect(res.body).toEqual({ message: FORGOT_PASSWORD_MESSAGE });
    }
  });

  it('matches the email case-insensitively', async () => {
    await forgot('AHMED@KhanCo.Example');
    expect(mailer.sent).toHaveLength(1);
  });

  it('sends nothing for a blocked account but still replies 202', async () => {
    await UserModel.updateOne({ email: EMAIL }, { status: 'blocked' }).setOptions(UNSCOPED);
    const res = await forgot();
    expect(res.status).toBe(202);
    expect(mailer.sent).toHaveLength(0);
  });

  it('sends nothing when the workspace is inactive but still replies 202', async () => {
    await WorkspaceModel.updateOne({}, { isActive: false });
    const res = await forgot();
    expect(res.status).toBe(202);
    expect(mailer.sent).toHaveLength(0);
  });

  it('on email failure: replies "try again later" and keeps no token (alternative 4)', async () => {
    mailer.fail = true;
    const res = await forgot();
    expect(res.status).toBe(503);
    const { error } = errorResponseSchema.parse(res.body);
    expect(error.code).toBe('SERVICE_UNAVAILABLE');
    expect(error.message).toMatch(/try again later/i);
    expect(await PasswordResetTokenModel.countDocuments()).toBe(0);
  });

  it('a failed send leaves an earlier link usable', async () => {
    await forgot();
    const firstToken = mailer.lastToken();
    mailer.fail = true;
    expect((await forgot()).status).toBe(503);
    mailer.fail = false;
    expect((await reset(firstToken)).status).toBe(204);
  });

  it('a new request invalidates the previous link', async () => {
    await forgot();
    const firstToken = mailer.lastToken();
    await forgot();
    const secondToken = mailer.lastToken();
    expect(secondToken).not.toBe(firstToken);

    const stale = await reset(firstToken);
    expect(stale.status).toBe(400);
    expect(stale.body.error.code).toBe('TOKEN_INVALID');
    expect((await reset(secondToken)).status).toBe(204);
  });

  it('rejects an invalid email with 400', async () => {
    const res = await forgot('not-an-email');
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');
  });

  it('is rate-limited per IP and email (ADR-007 decision 12)', async () => {
    app = buildTestApp({ AUTH_RATE_LIMIT_MAX: 2 }, () => 'up', clock.now, mailer);
    await forgot();
    await forgot();
    const res = await forgot();
    expect(res.status).toBe(429);
    expect(res.body.error.code).toBe('RATE_LIMITED');
  });

  it('counts each email separately from the same IP', async () => {
    app = buildTestApp({ AUTH_RATE_LIMIT_MAX: 2 }, () => 'up', clock.now, mailer);
    await forgot();
    await forgot();
    expect((await forgot('someone-else@khanco.example')).status).toBe(202);
  });
});

describe(
  'reset-password rate limit (ADR-007 decision 12)',
  { timeout: RESET_TEST_TIMEOUT_MS },
  () => {
    it('limits reset attempts per IP, which also slows token guessing', async () => {
      app = buildTestApp({ AUTH_RATE_LIMIT_MAX: 2 }, () => 'up', clock.now, mailer);
      expect((await reset('guess-one')).status).toBe(400);
      expect((await reset('guess-two')).status).toBe(400);
      const res = await reset('guess-three');
      expect(res.status).toBe(429);
      expect(res.body.error.code).toBe('RATE_LIMITED');
    });
  },
);

describe('POST /api/v1/auth/reset-password (UC-04)', { timeout: RESET_TEST_TIMEOUT_MS }, () => {
  let token: string;

  beforeEach(async () => {
    await forgot();
    token = mailer.lastToken();
  });

  it('sets the new password: new one works, old one does not (204)', async () => {
    const res = await reset(token);
    expect(res.status).toBe(204);
    expect((await login(NEW_PASSWORD)).status).toBe(200);
    expect((await login(OLD_PASSWORD)).status).toBe(401);
  });

  it('stores the new password as a bcrypt cost-12 hash', async () => {
    await reset(token);
    const user = await UserModel.findOne({ email: EMAIL })
      .setOptions(UNSCOPED)
      .select('+passwordHash');
    expect(user?.passwordHash.startsWith('$2b$12$')).toBe(true);
  });

  it('marks the link used, so it cannot be reused', async () => {
    await reset(token);
    const again = await reset(token, 'another-strong-pass-4455');
    expect(again.status).toBe(400);
    expect(again.body.error).toEqual({
      code: 'TOKEN_INVALID',
      message: 'This reset link is invalid or has expired.',
    });
    expect((await PasswordResetTokenModel.findOne())?.isUsed).toBe(true);
  });

  it('rejects a link after 30 minutes (alternative 2)', async () => {
    clock.advanceSeconds(RESET_TTL_SECONDS);
    const res = await reset(token);
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('TOKEN_INVALID');
    expect((await login(OLD_PASSWORD)).status).toBe(200);
  });

  it('accepts a link just before it expires', async () => {
    clock.advanceSeconds(RESET_TTL_SECONDS - 1);
    expect((await reset(token)).status).toBe(204);
  });

  it('rejects an unknown token', async () => {
    const res = await reset('this-is-not-a-real-token');
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('TOKEN_INVALID');
  });

  it('rejects a weak password with the specific rule and keeps the link usable (alternative 3)', async () => {
    const weak = await reset(token, 'too-short');
    expect(weak.status).toBe(400);
    const { error } = errorResponseSchema.parse(weak.body);
    expect(error.code).toBe('VALIDATION_ERROR');
    expect(error.details?.map((d) => d.rule)).toContain('too_short');
    expect((await PasswordResetTokenModel.findOne())?.isUsed).toBe(false);
    expect((await reset(token)).status).toBe(204);
  });

  it('rejects a new password that contains the email', async () => {
    const res = await reset(token, `x-${EMAIL}-x`);
    expect(res.status).toBe(400);
    expect(res.body.error.details.map((d: { rule: string }) => d.rule)).toContain('contains_email');
  });

  it('signs the user out everywhere (ADR-007 decision 13)', async () => {
    const loggedIn = await login(OLD_PASSWORD);
    const raw = loggedIn.headers['set-cookie'] as unknown as string[];
    const cookie =
      (raw.find((c) => c.startsWith(`${REFRESH_COOKIE_NAME}=`)) ?? '').split(';')[0] ?? '';
    expect(await SessionModel.countDocuments({ revokedAt: null })).toBe(1);

    await reset(token);
    expect(await SessionModel.countDocuments({ revokedAt: null })).toBe(0);
    const refresh = await request(app)
      .post('/api/v1/auth/refresh')
      .set('Origin', TEST_WEB_ORIGIN)
      .set('Cookie', cookie);
    expect(refresh.status).toBe(401);
  });

  it('clears a login lockout, since the user proved they own the email', async () => {
    for (let i = 0; i < 3; i++) await login('wrong-password-wrong');
    expect((await login(OLD_PASSWORD)).status).toBe(401); // locked
    await reset(token);
    expect((await login(NEW_PASSWORD)).status).toBe(200);
  });
});
