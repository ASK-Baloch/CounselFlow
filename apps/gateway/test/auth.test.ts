import {
  errorResponseSchema,
  loginResponseSchema,
  registerResponseSchema,
} from '@counselflow/shared';
import bcrypt from 'bcrypt';
import express, { type Express } from 'express';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { REFRESH_COOKIE_NAME } from '../src/auth/cookies.js';
import { getAuthContext, requireAuth } from '../src/auth/requireAuth.js';
import { AccessTokens } from '../src/auth/tokens.js';
import { createLogger } from '../src/lib/logger.js';
import { createErrorHandler } from '../src/middleware/errorHandler.js';
import { SessionModel, UserModel, WorkspaceModel } from '../src/models/index.js';
import { TEST_JWT_SECRET, TEST_WEB_ORIGIN, TestClock, buildTestApp } from './helpers.js';
import {
  TEST_DB_STARTUP_TIMEOUT_MS,
  clearTestDatabase,
  startTestDatabase,
  UNSCOPED,
  stopTestDatabase,
} from './testDatabase.js';

// bcrypt at cost 12 is deliberately slow; several hashes run per test.
const AUTH_TEST_TIMEOUT_MS = 30_000;
const LOCKOUT_SECONDS = 15 * 60;
const ACCESS_TTL_SECONDS = 15 * 60;

// Fake test-only password; never a real credential.
const STRONG_PASSWORD = 'violet-anchor-meadow-1987'; // gitleaks:allow
const REGISTRATION = {
  fullName: 'Ahmed Khan',
  email: 'Ahmed@KhanCo.example',
  password: STRONG_PASSWORD,
  firmName: 'Khan & Co',
};

let clock: TestClock;
let app: Express;

beforeAll(startTestDatabase, TEST_DB_STARTUP_TIMEOUT_MS);
afterAll(stopTestDatabase);
beforeEach(async () => {
  await clearTestDatabase();
  clock = new TestClock();
  app = buildTestApp({}, () => 'up', clock.now);
});

function register(overrides: Partial<typeof REGISTRATION> = {}) {
  return request(app)
    .post('/api/v1/auth/register')
    .send({ ...REGISTRATION, ...overrides });
}

function login(email = REGISTRATION.email, password = STRONG_PASSWORD) {
  return request(app).post('/api/v1/auth/login').send({ email, password });
}

function refreshCookieFrom(res: request.Response): string {
  const raw = res.headers['set-cookie'] as unknown as string[] | undefined;
  const cookie = raw?.find((c) => c.startsWith(`${REFRESH_COOKIE_NAME}=`));
  if (!cookie) throw new Error('no refresh cookie set');
  return cookie;
}

function cookiePair(setCookie: string): string {
  return setCookie.split(';')[0] ?? '';
}

function refresh(cookie: string) {
  return request(app)
    .post('/api/v1/auth/refresh')
    .set('Origin', TEST_WEB_ORIGIN)
    .set('Cookie', cookiePair(cookie));
}

describe('POST /api/v1/auth/register (UC-01)', { timeout: AUTH_TEST_TIMEOUT_MS }, () => {
  it('creates the workspace and an admin user, returns 201 and sets no cookie (C3)', async () => {
    const res = await register();
    expect(res.status).toBe(201);
    const body = registerResponseSchema.parse(res.body);
    expect(body.user).toMatchObject({
      fullName: 'Ahmed Khan',
      email: 'ahmed@khanco.example',
      role: 'admin',
      status: 'active',
      workspaceId: body.workspace.id,
    });
    expect(body.workspace).toMatchObject({ firmName: 'Khan & Co', subscriptionTier: 'free' });
    expect(res.headers['set-cookie']).toBeUndefined();
    expect(JSON.stringify(res.body)).not.toContain('passwordHash');
    expect(JSON.stringify(res.body)).not.toContain(STRONG_PASSWORD);
  });

  it('stores the password as a bcrypt hash with cost 12', async () => {
    await register();
    const user = await UserModel.findOne({ email: 'ahmed@khanco.example' })
      .setOptions(UNSCOPED)
      .select('+passwordHash');
    expect(user?.passwordHash.startsWith('$2b$12$')).toBe(true);
    expect(await bcrypt.compare(STRONG_PASSWORD, user?.passwordHash ?? '')).toBe(true);
  });

  it('rejects a duplicate email (any case) with 409 and creates no second workspace', async () => {
    await register();
    const res = await register({ email: 'AHMED@khanco.EXAMPLE', firmName: 'Second Firm' });
    expect(res.status).toBe(409);
    expect(errorResponseSchema.parse(res.body).error).toEqual({
      code: 'EMAIL_TAKEN',
      message: 'An account with this email already exists.',
    });
    // The transaction rolled back: the second workspace was never committed (SD 01 atomicity).
    expect(await WorkspaceModel.countDocuments()).toBe(1);
    expect(await UserModel.countDocuments().setOptions(UNSCOPED)).toBe(1);
  });

  it('reports each missing or invalid field', async () => {
    const res = await request(app)
      .post('/api/v1/auth/register')
      .send({ fullName: '', email: 'not-an-email', password: STRONG_PASSWORD });
    expect(res.status).toBe(400);
    const { error } = errorResponseSchema.parse(res.body);
    expect(error.code).toBe('VALIDATION_ERROR');
    const fields = error.details?.map((d) => d.field).sort();
    expect(fields).toEqual(['email', 'firmName', 'fullName']);
  });

  it.each([
    ['too_short', 'short-pass'],
    ['too_long', 'a'.repeat(65)],
    ['too_many_bytes', '😀'.repeat(20)],
    ['contains_email', 'my-ahmed@khanco.example-pw'],
    ['common', '123456789123456789'],
  ])('rejects a weak password and names the rule: %s (C11)', async (rule, password) => {
    const res = await register({ password });
    expect(res.status).toBe(400);
    const rules = errorResponseSchema.parse(res.body).error.details?.map((d) => d.rule);
    expect(rules).toContain(rule);
    expect(await UserModel.countDocuments().setOptions(UNSCOPED)).toBe(0);
    expect(await WorkspaceModel.countDocuments()).toBe(0);
  });

  it('strips $-operator keys from the body (NoSQL injection)', async () => {
    const res = await request(app)
      .post('/api/v1/auth/register')
      .send({ ...REGISTRATION, email: { $gt: '' } });
    expect(res.status).toBe(400);
    expect(errorResponseSchema.parse(res.body).error.code).toBe('VALIDATION_ERROR');
  });
});

describe('POST /api/v1/auth/login (UC-02, C4)', { timeout: AUTH_TEST_TIMEOUT_MS }, () => {
  beforeEach(async () => {
    await register();
  });

  it('returns an access token, user and workspace, and sets a secure refresh cookie', async () => {
    const res = await login();
    expect(res.status).toBe(200);
    const body = loginResponseSchema.parse(res.body);
    expect(body.tokenType).toBe('Bearer');
    expect(body.expiresIn).toBe(ACCESS_TTL_SECONDS);
    expect(body.user.email).toBe('ahmed@khanco.example');
    expect(body.user.lastLoginAt).toBe(clock.now().toISOString());
    expect(body.workspace.firmName).toBe('Khan & Co');

    const cookie = refreshCookieFrom(res);
    expect(cookie).toMatch(/HttpOnly/i);
    expect(cookie).toMatch(/SameSite=Lax/i);
    expect(cookie).toMatch(/Path=\/api\/v1\/auth/);
    expect(await SessionModel.countDocuments({ revokedAt: null })).toBe(1);
  });

  it('stores only a hash of the refresh token (C6)', async () => {
    const res = await login();
    const token = decodeURIComponent(cookiePair(refreshCookieFrom(res)).split('=')[1] ?? '');
    const session = await SessionModel.findOne();
    expect(session?.tokenHash).toMatch(/^[a-f0-9]{64}$/);
    expect(session?.tokenHash).not.toBe(token);
  });

  it('gives the same 401 for a wrong password and an unknown email', async () => {
    const wrongPassword = await login(REGISTRATION.email, 'wrong-password-wrong');
    const unknownEmail = await login('nobody@khanco.example', STRONG_PASSWORD);
    expect(wrongPassword.status).toBe(401);
    expect(unknownEmail.status).toBe(401);
    expect(wrongPassword.body).toEqual(unknownEmail.body);
    expect(wrongPassword.body.error.code).toBe('INVALID_CREDENTIALS');
    expect(wrongPassword.body.error.message).toMatch(/^Invalid email or password\./);
  });

  it('locks the account for 15 minutes after 3 consecutive failures, then allows login', async () => {
    for (let i = 0; i < 3; i++) {
      expect((await login(REGISTRATION.email, 'wrong-password-wrong')).status).toBe(401);
    }
    const lockedAttempt = await login();
    expect(lockedAttempt.status).toBe(401);
    expect(lockedAttempt.body.error.code).toBe('INVALID_CREDENTIALS');

    clock.advanceSeconds(LOCKOUT_SECONDS - 1);
    expect((await login()).status).toBe(401);

    clock.advanceSeconds(2);
    expect((await login()).status).toBe(200);
  });

  it('resets the failure counter after a successful login', async () => {
    await login(REGISTRATION.email, 'wrong-password-wrong');
    await login(REGISTRATION.email, 'wrong-password-wrong');
    expect((await login()).status).toBe(200);
    await login(REGISTRATION.email, 'wrong-password-wrong');
    await login(REGISTRATION.email, 'wrong-password-wrong');
    // Only 2 consecutive failures since the success, so the account is not locked.
    expect((await login()).status).toBe(200);
  });

  it('returns 403 ACCOUNT_BLOCKED for a blocked account with the right password', async () => {
    await UserModel.updateOne({ email: 'ahmed@khanco.example' }, { status: 'blocked' }).setOptions(
      UNSCOPED,
    );
    const res = await login();
    expect(res.status).toBe(403);
    expect(res.body.error).toEqual({
      code: 'ACCOUNT_BLOCKED',
      message: 'Your account has been deactivated. Please contact your administrator.',
    });
    expect(res.headers['set-cookie']).toBeUndefined();
  });

  it('does not reveal a blocked account to someone with the wrong password', async () => {
    await UserModel.updateOne({ email: 'ahmed@khanco.example' }, { status: 'blocked' }).setOptions(
      UNSCOPED,
    );
    const res = await login(REGISTRATION.email, 'wrong-password-wrong');
    expect(res.status).toBe(401);
    expect(res.body.error.code).toBe('INVALID_CREDENTIALS');
  });

  it('returns 403 WORKSPACE_INACTIVE when the workspace is deactivated', async () => {
    await WorkspaceModel.updateOne({}, { isActive: false });
    const res = await login();
    expect(res.status).toBe(403);
    expect(res.body.error).toEqual({
      code: 'WORKSPACE_INACTIVE',
      message:
        "Your organization's workspace has been deactivated. Please contact your administrator.",
    });
    expect(res.headers['set-cookie']).toBeUndefined();
    expect(await SessionModel.countDocuments()).toBe(0);
  });

  it('does not reveal an inactive workspace to someone with the wrong password', async () => {
    await WorkspaceModel.updateOne({}, { isActive: false });
    const res = await login(REGISTRATION.email, 'wrong-password-wrong');
    expect(res.status).toBe(401);
    expect(res.body.error.code).toBe('INVALID_CREDENTIALS');
  });

  it('rate-limits credential attempts per IP and email (ADR-007 decision 12)', async () => {
    app = buildTestApp({ AUTH_RATE_LIMIT_MAX: 2 }, () => 'up', clock.now);
    await login(REGISTRATION.email, 'wrong-password-wrong');
    await login(REGISTRATION.email, 'wrong-password-wrong');
    const res = await login();
    expect(res.status).toBe(429);
    expect(res.body.error.code).toBe('RATE_LIMITED');
  });
});

describe(
  'POST /api/v1/auth/refresh (rotation, reuse detection)',
  { timeout: AUTH_TEST_TIMEOUT_MS },
  () => {
    let cookie: string;

    beforeEach(async () => {
      await register();
      cookie = refreshCookieFrom(await login());
    });

    it('rotates the refresh token and returns a new access token', async () => {
      const res = await refresh(cookie);
      expect(res.status).toBe(200);
      expect(res.body.accessToken).toEqual(expect.any(String));
      const rotated = refreshCookieFrom(res);
      expect(cookiePair(rotated)).not.toBe(cookiePair(cookie));
      // The old session is now used up; only the new one is live, in the same family.
      const sessions = await SessionModel.find().sort({ createdAt: 1 });
      expect(sessions).toHaveLength(2);
      expect(sessions[0]?.revokedAt).not.toBeNull();
      expect(sessions[1]?.revokedAt).toBeNull();
      expect(sessions[1]?.familyId).toBe(sessions[0]?.familyId);
    });

    it('treats reuse of a rotated token as theft and revokes the whole family', async () => {
      const rotated = refreshCookieFrom(await refresh(cookie));
      const replay = await refresh(cookie);
      expect(replay.status).toBe(401);
      expect(replay.body.error.code).toBe('TOKEN_INVALID');
      // The legitimate holder's newer token is revoked too.
      expect((await refresh(rotated)).status).toBe(401);
      expect(await SessionModel.countDocuments({ revokedAt: null })).toBe(0);
    });

    it('returns 401 UNAUTHORIZED without a cookie', async () => {
      const res = await request(app).post('/api/v1/auth/refresh').set('Origin', TEST_WEB_ORIGIN);
      expect(res.status).toBe(401);
      expect(res.body.error.code).toBe('UNAUTHORIZED');
    });

    it('rejects a request from another origin (CSRF, ADR-007 decision 8)', async () => {
      const res = await request(app)
        .post('/api/v1/auth/refresh')
        .set('Origin', 'https://evil.example')
        .set('Cookie', cookiePair(cookie));
      expect(res.status).toBe(403);
      expect(res.body.error.code).toBe('FORBIDDEN');
    });

    it('rejects an expired refresh token', async () => {
      clock.advanceSeconds(7 * 24 * 60 * 60 + 1);
      expect((await refresh(cookie)).status).toBe(401);
    });

    it('rejects refresh for a user blocked after login', async () => {
      await UserModel.updateOne(
        { email: 'ahmed@khanco.example' },
        { status: 'blocked' },
      ).setOptions(UNSCOPED);
      const res = await refresh(cookie);
      expect(res.status).toBe(403);
      expect(res.body.error.code).toBe('ACCOUNT_BLOCKED');
    });

    it('rejects refresh when the workspace was deactivated after login', async () => {
      await WorkspaceModel.updateOne({}, { isActive: false });
      const res = await refresh(cookie);
      expect(res.status).toBe(403);
      expect(res.body.error.code).toBe('WORKSPACE_INACTIVE');
      expect(await SessionModel.countDocuments({ revokedAt: null })).toBe(0);
    });

    it('slides the 7-day idle timeout but stops at the 30-day absolute cap', async () => {
      const SIX_DAYS = 6 * 24 * 60 * 60;
      const loginTime = clock.now().getTime();
      let current = cookie;
      // Refreshing every 6 days keeps the session alive (each refresh extends the idle timeout)...
      for (let day = 6; day <= 24; day += 6) {
        clock.advanceSeconds(SIX_DAYS);
        const res = await refresh(current);
        expect(res.status, `refresh on day ${day}`).toBe(200);
        current = refreshCookieFrom(res);
      }
      // ...but the latest session's expiry is capped at login + 30 days, not day 24 + 7 days.
      const latest = await SessionModel.findOne({ revokedAt: null });
      const thirtyDaysMs = 30 * 24 * 60 * 60 * 1000;
      expect(latest?.expiresAt.getTime()).toBe(loginTime + thirtyDaysMs);
      expect(latest?.absoluteExpiresAt.getTime()).toBe(loginTime + thirtyDaysMs);

      clock.advanceSeconds(SIX_DAYS); // day 30
      const res = await refresh(current);
      expect(res.status).toBe(401);
      expect(res.body.error.code).toBe('TOKEN_INVALID');
    });

    it('rejects refresh past the absolute cap even if the idle timeout has not passed', async () => {
      const session = await SessionModel.findOne({ revokedAt: null });
      // Simulate a session whose idle expiry is still in the future but whose cap has passed.
      await SessionModel.updateOne(
        { _id: session?._id },
        { absoluteExpiresAt: new Date(clock.now().getTime() - 1000) },
      );
      const res = await refresh(cookie);
      expect(res.status).toBe(401);
      expect(await SessionModel.countDocuments({ revokedAt: null })).toBe(0);
    });

    it('lets the user log in again after the cap, starting a new 30-day family', async () => {
      clock.advanceSeconds(31 * 24 * 60 * 60);
      expect((await refresh(cookie)).status).toBe(401);
      const res = await login();
      expect(res.status).toBe(200);
      // The expired session from the first login still exists (expiry alone rejects it), so
      // take the newest one.
      const fresh = await SessionModel.findOne().sort({ createdAt: -1 });
      expect(fresh?.absoluteExpiresAt.getTime()).toBe(
        clock.now().getTime() + 30 * 24 * 60 * 60 * 1000,
      );
    });
  },
);

describe('POST /api/v1/auth/logout (UC-03, C9)', { timeout: AUTH_TEST_TIMEOUT_MS }, () => {
  let accessToken: string;
  let cookie: string;

  beforeEach(async () => {
    await register();
    const res = await login();
    accessToken = res.body.accessToken as string;
    cookie = refreshCookieFrom(res);
  });

  function logout(withCookie: string | null = cookie) {
    const req = request(app).post('/api/v1/auth/logout').set('Origin', TEST_WEB_ORIGIN);
    return withCookie ? req.set('Cookie', cookiePair(withCookie)) : req;
  }

  it('uses the refresh cookie alone: 204, cookie cleared, session family revoked', async () => {
    const res = await logout();
    expect(res.status).toBe(204);
    expect(refreshCookieFrom(res)).toMatch(/Expires=Thu, 01 Jan 1970/);
    expect(await SessionModel.countDocuments({ revokedAt: null })).toBe(0);
  });

  it('invalidates the access token immediately, before it expires (C9)', async () => {
    expect((await probe(accessToken)).status).toBe(200);
    await logout();
    const res = await probe(accessToken);
    expect(res.status).toBe(401);
    expect(res.body.error.code).toBe('TOKEN_INVALID');
  });

  it('invalidates the refresh token too', async () => {
    await logout();
    expect((await refresh(cookie)).status).toBe(401);
  });

  it('is idempotent: a second logout with the same cookie still returns 204', async () => {
    await logout();
    const again = await logout();
    expect(again.status).toBe(204);
    expect(refreshCookieFrom(again)).toMatch(/Expires=Thu, 01 Jan 1970/);
  });

  it('returns 204 and clears the cookie even with no cookie at all', async () => {
    const res = await logout(null);
    expect(res.status).toBe(204);
    expect(refreshCookieFrom(res)).toMatch(/Expires=Thu, 01 Jan 1970/);
    // Nothing was revoked: the logged-in session is untouched.
    expect(await SessionModel.countDocuments({ revokedAt: null })).toBe(1);
  });

  it('does not need an access token', async () => {
    const res = await logout();
    expect(res.status).toBe(204);
  });

  it('rejects a request from another origin (CSRF) and keeps the session', async () => {
    const res = await request(app)
      .post('/api/v1/auth/logout')
      .set('Origin', 'https://evil.example')
      .set('Cookie', cookiePair(cookie));
    expect(res.status).toBe(403);
    expect(await SessionModel.countDocuments({ revokedAt: null })).toBe(1);
  });
});

// requireAuth guards every protected route from slice 1e on; probe it directly here.
function probeApp(): Express {
  const tokens = new AccessTokens(TEST_JWT_SECRET, ACCESS_TTL_SECONDS, clock.now);
  const probe = express();
  probe.get('/probe', requireAuth(tokens, clock.now), (_req, res) => {
    res.json(getAuthContext(res));
  });
  probe.use(createErrorHandler(createLogger('silent')));
  return probe;
}

function probe(token?: string) {
  const req = request(probeApp()).get('/probe');
  return token ? req.set('Authorization', `Bearer ${token}`) : req;
}

describe('requireAuth (SRS §3.4, C9)', { timeout: AUTH_TEST_TIMEOUT_MS }, () => {
  let accessToken: string;

  beforeEach(async () => {
    await register();
    accessToken = (await login()).body.accessToken as string;
  });

  it('accepts a valid token and exposes user, workspace, role and session', async () => {
    const res = await probe(accessToken);
    expect(res.status).toBe(200);
    const user = await UserModel.findOne({ email: 'ahmed@khanco.example' }).setOptions(UNSCOPED);
    expect(res.body).toMatchObject({
      userId: user?._id.toString(),
      workspaceId: user?.workspaceId.toString(),
      role: 'admin',
    });
  });

  it('returns 401 UNAUTHORIZED without a token', async () => {
    const res = await probe();
    expect(res.status).toBe(401);
    expect(res.body.error.code).toBe('UNAUTHORIZED');
  });

  it('rejects a tampered token', async () => {
    const [header, payload, signature] = accessToken.split('.');
    const flipped = `${signature?.[0] === 'A' ? 'B' : 'A'}${signature?.slice(1) ?? ''}`;
    const res = await probe(`${header}.${payload}.${flipped}`);
    expect(res.status).toBe(401);
    expect(res.body.error.code).toBe('TOKEN_INVALID');
  });

  it('rejects an expired token', async () => {
    clock.advanceSeconds(ACCESS_TTL_SECONDS + 1);
    const res = await probe(accessToken);
    expect(res.status).toBe(401);
    expect(res.body.error.code).toBe('TOKEN_INVALID');
  });

  it('rejects a token signed with a different key', async () => {
    const forger = new AccessTokens('y'.repeat(48), ACCESS_TTL_SECONDS, clock.now);
    const session = await SessionModel.findOne();
    const user = await UserModel.findOne().setOptions(UNSCOPED);
    const forged = await forger.sign({
      sub: user?._id.toString() ?? '',
      wid: user?.workspaceId.toString() ?? '',
      role: 'admin',
      sid: session?._id.toString() ?? '',
    });
    expect((await probe(forged)).status).toBe(401);
  });
});

function cookieNamed(res: request.Response, name: string): string | undefined {
  const raw = res.headers['set-cookie'] as unknown as string[] | undefined;
  return raw?.find((c) => c.startsWith(`${name}=`));
}

function authedGet(path: string, token: string) {
  return request(app).get(path).set('Authorization', `Bearer ${token}`);
}

describe('presence cookie cf_auth (ADR-007 decision 23)', { timeout: AUTH_TEST_TIMEOUT_MS }, () => {
  beforeEach(async () => {
    await register();
  });

  it('is set by login next to the refresh cookie: Path=/, HttpOnly, same expiry', async () => {
    const res = await login();
    const presence = cookieNamed(res, 'cf_auth');
    const refreshCookie = refreshCookieFrom(res);
    expect(presence).toMatch(/^cf_auth=1;/);
    expect(presence).toMatch(/Path=\/(;|$)/);
    expect(presence).toMatch(/HttpOnly/i);
    expect(presence).toMatch(/SameSite=Lax/i);
    const expiry = (c: string | undefined) => /Expires=([^;]+)/.exec(c ?? '')?.[1];
    expect(expiry(presence)).toBe(expiry(refreshCookie));
  });

  it('is re-set on refresh and cleared on logout', async () => {
    const cookie = refreshCookieFrom(await login());
    const refreshed = await refresh(cookie);
    expect(cookieNamed(refreshed, 'cf_auth')).toMatch(/^cf_auth=1;/);

    const out = await request(app)
      .post('/api/v1/auth/logout')
      .set('Origin', TEST_WEB_ORIGIN)
      .set('Cookie', cookiePair(refreshCookieFrom(refreshed)));
    expect(cookieNamed(out, 'cf_auth')).toMatch(/Expires=Thu, 01 Jan 1970/);
    expect(cookieNamed(out, 'cf_refresh')).toMatch(/Expires=Thu, 01 Jan 1970/);
  });

  it('is cleared when a refresh fails', async () => {
    const res = await request(app)
      .post('/api/v1/auth/refresh')
      .set('Origin', TEST_WEB_ORIGIN)
      .set('Cookie', 'cf_refresh=not-a-real-token');
    expect(res.status).toBe(401);
    expect(cookieNamed(res, 'cf_auth')).toMatch(/Expires=Thu, 01 Jan 1970/);
  });
});

describe(
  'several tabs in one login (ADR-007 decision 3, C9)',
  { timeout: AUTH_TEST_TIMEOUT_MS },
  () => {
    let tabA: string;
    let cookie: string;

    beforeEach(async () => {
      await register();
      const res = await login();
      tabA = res.body.accessToken as string;
      cookie = refreshCookieFrom(res);
    });

    it("a refresh in tab B does not invalidate tab A's access token", async () => {
      const tabB = (await refresh(cookie)).body.accessToken as string;
      expect((await authedGet('/api/v1/auth/me', tabA)).status).toBe(200);
      expect((await authedGet('/api/v1/auth/me', tabB)).status).toBe(200);
    });

    it('logout still ends every tab of the login immediately', async () => {
      const rotated = await refresh(cookie);
      const tabB = rotated.body.accessToken as string;
      await request(app)
        .post('/api/v1/auth/logout')
        .set('Origin', TEST_WEB_ORIGIN)
        .set('Cookie', cookiePair(refreshCookieFrom(rotated)));
      expect((await authedGet('/api/v1/auth/me', tabA)).status).toBe(401);
      expect((await authedGet('/api/v1/auth/me', tabB)).status).toBe(401);
    });

    it('reuse detection ends every tab of the login', async () => {
      await refresh(cookie);
      expect((await refresh(cookie)).status).toBe(401); // replay of a used token
      expect((await authedGet('/api/v1/auth/me', tabA)).status).toBe(401);
    });

    it('a different login on another device is unaffected by this logout', async () => {
      const other = await login();
      await request(app)
        .post('/api/v1/auth/logout')
        .set('Origin', TEST_WEB_ORIGIN)
        .set('Cookie', cookiePair(cookie));
      expect((await authedGet('/api/v1/auth/me', tabA)).status).toBe(401);
      expect((await authedGet('/api/v1/auth/me', other.body.accessToken as string)).status).toBe(
        200,
      );
    });
  },
);

describe(
  'disclaimer acceptance (SRS §3.7, ADR-007 decision 22)',
  { timeout: AUTH_TEST_TIMEOUT_MS },
  () => {
    let token: string;
    let cookie: string;

    beforeEach(async () => {
      await register();
      const res = await login();
      token = res.body.accessToken as string;
      cookie = refreshCookieFrom(res);
    });

    function accept(accessToken = token) {
      return request(app)
        .post('/api/v1/auth/disclaimer')
        .set('Authorization', `Bearer ${accessToken}`);
    }

    async function accepted(accessToken: string): Promise<boolean> {
      const res = await authedGet('/api/v1/auth/me', accessToken);
      return res.body.session.disclaimerAccepted as boolean;
    }

    it('starts unaccepted for a new login and is accepted after POST /disclaimer', async () => {
      expect(await accepted(token)).toBe(false);
      expect((await accept()).status).toBe(204);
      expect(await accepted(token)).toBe(true);
    });

    it('covers other tabs of the same login, including tokens from later refreshes', async () => {
      const rotated = await refresh(cookie);
      const tabB = rotated.body.accessToken as string;
      await accept(token); // accepted in tab A
      expect(await accepted(tabB)).toBe(true); // tab B sees it

      // A refresh after acceptance carries it to the new session and token.
      const later = await refresh(refreshCookieFrom(rotated));
      expect(later.status).toBe(200);
      expect(await accepted(later.body.accessToken as string)).toBe(true);
    });

    it('is shown again after a new login', async () => {
      await accept();
      const second = await login();
      expect(await accepted(second.body.accessToken as string)).toBe(false);
    });

    it('requires an access token', async () => {
      const res = await request(app).post('/api/v1/auth/disclaimer');
      expect(res.status).toBe(401);
    });

    it('is idempotent', async () => {
      await accept();
      expect((await accept()).status).toBe(204);
      expect(await accepted(token)).toBe(true);
    });
  },
);
