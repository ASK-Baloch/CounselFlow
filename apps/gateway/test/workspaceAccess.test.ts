import {
  changeRoleResponseSchema,
  currentWorkspaceResponseSchema,
  meResponseSchema,
} from '@counselflow/shared';
import bcrypt from 'bcrypt';
import type { Express } from 'express';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { REFRESH_COOKIE_NAME } from '../src/auth/cookies.js';
import { UnscopedQueryError } from '../src/db/workspaceScopedPlugin.js';
import { SessionModel, UserModel, type UserRole } from '../src/models/index.js';
import { TEST_WEB_ORIGIN, TestClock, buildTestApp } from './helpers.js';
import {
  TEST_DB_STARTUP_TIMEOUT_MS,
  UNSCOPED,
  clearTestDatabase,
  startTestDatabase,
  stopTestDatabase,
} from './testDatabase.js';

const TEST_TIMEOUT_MS = 60_000;
// Fake test-only password; never a real credential.
const PASSWORD = 'violet-anchor-meadow-1987'; // gitleaks:allow

interface Member {
  id: string;
  email: string;
  workspaceId: string;
  accessToken: string;
  cookie: string;
}

let clock: TestClock;
let app: Express;
let passwordHash: string;

beforeAll(async () => {
  await startTestDatabase();
  passwordHash = await bcrypt.hash(PASSWORD, 12);
}, TEST_DB_STARTUP_TIMEOUT_MS);
afterAll(stopTestDatabase);
beforeEach(async () => {
  await clearTestDatabase();
  clock = new TestClock();
  app = buildTestApp({}, () => 'up', clock.now);
});

async function login(email: string): Promise<Member> {
  const res = await request(app).post('/api/v1/auth/login').send({ email, password: PASSWORD });
  expect(res.status, `login ${email}`).toBe(200);
  const raw = res.headers['set-cookie'] as unknown as string[];
  const cookie = (raw.find((c) => c.startsWith(`${REFRESH_COOKIE_NAME}=`)) ?? '').split(';')[0];
  return {
    id: res.body.user.id as string,
    email,
    workspaceId: res.body.user.workspaceId as string,
    accessToken: res.body.accessToken as string,
    cookie: cookie ?? '',
  };
}

/** Registers a firm; its first user is the admin (UC-01). */
async function registerFirm(firm: string, email: string): Promise<Member> {
  const res = await request(app)
    .post('/api/v1/auth/register')
    .send({ fullName: `${firm} Admin`, email, password: PASSWORD, firmName: firm });
  expect(res.status).toBe(201);
  return login(email);
}

/** Adds a member directly (there is no invite endpoint yet) and logs them in. */
async function addMember(workspaceId: string, email: string, role: UserRole): Promise<Member> {
  await UserModel.create({ workspaceId, fullName: email, email, passwordHash, role });
  return login(email);
}

function get(path: string, member: Member) {
  return request(app).get(path).set('Authorization', `Bearer ${member.accessToken}`);
}

function changeRole(actor: Member, targetId: string, role: string) {
  return request(app)
    .patch(`/api/v1/users/${targetId}/role`)
    .set('Authorization', `Bearer ${actor.accessToken}`)
    .send({ role });
}

async function roleOf(userId: string): Promise<string | undefined> {
  return (await UserModel.findById(userId).setOptions(UNSCOPED))?.role;
}

describe('workspace-scope plugin (SRS §3.4)', { timeout: TEST_TIMEOUT_MS }, () => {
  it('rejects a users query that does not filter by workspaceId', async () => {
    await expect(UserModel.find({ email: 'x@example.com' }).exec()).rejects.toBeInstanceOf(
      UnscopedQueryError,
    );
    await expect(UserModel.countDocuments().exec()).rejects.toBeInstanceOf(UnscopedQueryError);
    await expect(
      UserModel.updateMany({}, { $set: { role: 'admin' } }).exec(),
    ).rejects.toBeInstanceOf(UnscopedQueryError);
    await expect(UserModel.deleteMany({}).exec()).rejects.toBeInstanceOf(UnscopedQueryError);
  });

  it('allows a query that filters by workspaceId', async () => {
    const admin = await registerFirm('Khan & Co', 'admin@khanco.example');
    expect(await UserModel.countDocuments({ workspaceId: admin.workspaceId }).exec()).toBe(1);
  });
});

describe('GET /api/v1/auth/me', { timeout: TEST_TIMEOUT_MS }, () => {
  it('returns the caller and their own workspace (UC-02 step 8)', async () => {
    const admin = await registerFirm('Khan & Co', 'admin@khanco.example');
    const res = await get('/api/v1/auth/me', admin);
    expect(res.status).toBe(200);
    const body = meResponseSchema.parse(res.body);
    expect(body.user).toMatchObject({ id: admin.id, email: admin.email, role: 'admin' });
    expect(body.workspace).toMatchObject({ id: admin.workspaceId, firmName: 'Khan & Co' });
  });

  it('requires a valid access token', async () => {
    expect((await request(app).get('/api/v1/auth/me')).status).toBe(401);
  });
});

describe('GET /api/v1/workspaces/current', { timeout: TEST_TIMEOUT_MS }, () => {
  it('returns the caller’s workspace summary with its user count', async () => {
    const admin = await registerFirm('Khan & Co', 'admin@khanco.example');
    await addMember(admin.workspaceId, 'standard@khanco.example', 'standard');
    const res = await get('/api/v1/workspaces/current', admin);
    expect(res.status).toBe(200);
    expect(currentWorkspaceResponseSchema.parse(res.body)).toEqual({
      workspace: { id: admin.workspaceId, firmName: 'Khan & Co', subscriptionTier: 'free' },
      userCount: 2,
    });
  });

  it('is available to standard users too', async () => {
    const admin = await registerFirm('Khan & Co', 'admin@khanco.example');
    const member = await addMember(admin.workspaceId, 'standard@khanco.example', 'standard');
    expect((await get('/api/v1/workspaces/current', member)).status).toBe(200);
  });
});

describe('PATCH /api/v1/users/:id/role (SRS-07)', { timeout: TEST_TIMEOUT_MS }, () => {
  let admin: Member;
  let member: Member;

  beforeEach(async () => {
    admin = await registerFirm('Khan & Co', 'admin@khanco.example');
    member = await addMember(admin.workspaceId, 'standard@khanco.example', 'standard');
  });

  it('lets an admin promote a standard user', async () => {
    const res = await changeRole(admin, member.id, 'admin');
    expect(res.status).toBe(200);
    expect(changeRoleResponseSchema.parse(res.body).user).toMatchObject({
      id: member.id,
      role: 'admin',
    });
    expect(await roleOf(member.id)).toBe('admin');
  });

  it('forbids a standard user from changing roles (SRS-06)', async () => {
    const res = await changeRole(member, admin.id, 'standard');
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('FORBIDDEN');
    expect(await roleOf(admin.id)).toBe('admin');
  });

  it("revokes the changed user's sessions so the new role applies at once", async () => {
    expect((await get('/api/v1/auth/me', member)).status).toBe(200);
    await changeRole(admin, member.id, 'admin');
    // The member's old token (role: standard) is dead immediately...
    const stale = await get('/api/v1/auth/me', member);
    expect(stale.status).toBe(401);
    expect(await SessionModel.countDocuments({ userId: member.id, revokedAt: null })).toBe(0);
    // ...and logging in again issues a token with the new role.
    const relogged = await login(member.email);
    const me = await get('/api/v1/auth/me', relogged);
    expect(me.body.user.role).toBe('admin');
  });

  it("does not touch the acting admin's own session when changing someone else", async () => {
    await changeRole(admin, member.id, 'admin');
    expect((await get('/api/v1/auth/me', admin)).status).toBe(200);
  });

  it('refuses to demote the last admin, including an admin demoting themselves', async () => {
    const res = await changeRole(admin, admin.id, 'standard');
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('LAST_ADMIN_REQUIRED');
    expect(res.body.error.message).toMatch(/at least one administrator/);
    expect(await roleOf(admin.id)).toBe('admin');
    // Nothing was revoked by the refused change.
    expect((await get('/api/v1/auth/me', admin)).status).toBe(200);
  });

  it('lets an admin demote themselves when another active admin exists', async () => {
    await changeRole(admin, member.id, 'admin');
    const res = await changeRole(admin, admin.id, 'standard');
    expect(res.status).toBe(200);
    expect(await roleOf(admin.id)).toBe('standard');
    // Their own sessions are revoked, so their admin token stops working at once.
    expect((await get('/api/v1/auth/me', admin)).status).toBe(401);
  });

  it('does not count a blocked admin as a remaining admin', async () => {
    const other = await addMember(admin.workspaceId, 'other-admin@khanco.example', 'admin');
    await UserModel.updateOne(
      { _id: other.id, workspaceId: admin.workspaceId },
      { $set: { status: 'blocked' } },
    );
    const res = await changeRole(admin, admin.id, 'standard');
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('LAST_ADMIN_REQUIRED');
    expect(await roleOf(admin.id)).toBe('admin');
  });

  it('treats setting the same role as a no-op that keeps sessions', async () => {
    const res = await changeRole(admin, member.id, 'standard');
    expect(res.status).toBe(200);
    expect((await get('/api/v1/auth/me', member)).status).toBe(200);
  });

  it('rejects an unknown role with 400', async () => {
    const res = await changeRole(admin, member.id, 'owner');
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');
  });

  it('returns 404 for a malformed or unknown user id', async () => {
    expect((await changeRole(admin, 'not-an-id', 'admin')).status).toBe(404);
    expect((await changeRole(admin, 'aaaaaaaaaaaaaaaaaaaaaaaa', 'admin')).status).toBe(404);
  });
});

describe('cross-workspace isolation (SRS §3.4, SRS-11)', { timeout: TEST_TIMEOUT_MS }, () => {
  let adminA: Member;
  let adminB: Member;
  let memberB: Member;

  beforeEach(async () => {
    adminA = await registerFirm('Firm A', 'admin@firm-a.example');
    adminB = await registerFirm('Firm B', 'admin@firm-b.example');
    memberB = await addMember(adminB.workspaceId, 'member@firm-b.example', 'standard');
  });

  it("an admin of A cannot change a role in B: 404, and B's user is untouched", async () => {
    const res = await changeRole(adminA, memberB.id, 'admin');
    expect(res.status).toBe(404);
    expect(res.body.error).toEqual({ code: 'NOT_FOUND', message: 'User not found.' });
    expect(await roleOf(memberB.id)).toBe('standard');
    // B's sessions were not revoked by A's attempt.
    expect((await get('/api/v1/auth/me', memberB)).status).toBe(200);
  });

  it("an admin of A cannot demote B's admin: 404", async () => {
    expect((await changeRole(adminA, adminB.id, 'standard')).status).toBe(404);
    expect(await roleOf(adminB.id)).toBe('admin');
  });

  it('a user in B gets the same 404 for a user of A as for a non-existent user', async () => {
    const promoteB = await changeRole(adminB, memberB.id, 'admin');
    expect(promoteB.status).toBe(200);
    const memberBAdmin = await login(memberB.email);
    const crossTenant = await changeRole(memberBAdmin, adminA.id, 'standard');
    const missing = await changeRole(memberBAdmin, 'bbbbbbbbbbbbbbbbbbbbbbbb', 'standard');
    expect(crossTenant.status).toBe(404);
    expect(crossTenant.body).toEqual(missing.body);
  });

  it('each user only ever sees their own workspace', async () => {
    const meA = await get('/api/v1/auth/me', adminA);
    const wsA = await get('/api/v1/workspaces/current', adminA);
    const wsB = await get('/api/v1/workspaces/current', memberB);
    expect(meA.body.workspace.id).toBe(adminA.workspaceId);
    expect(wsA.body).toMatchObject({ workspace: { firmName: 'Firm A' }, userCount: 1 });
    expect(wsB.body).toMatchObject({ workspace: { firmName: 'Firm B' }, userCount: 2 });
  });

  it('there is no route that accepts another workspace id', async () => {
    const res = await get(`/api/v1/workspaces/${adminB.workspaceId}`, adminA);
    expect(res.status).toBe(404);
    expect(res.body.error.code).toBe('NOT_FOUND');
  });
});

describe('logout of a role-changed user', { timeout: TEST_TIMEOUT_MS }, () => {
  it('stays idempotent after their sessions were revoked by a role change', async () => {
    const admin = await registerFirm('Khan & Co', 'admin@khanco.example');
    const member = await addMember(admin.workspaceId, 'standard@khanco.example', 'standard');
    await changeRole(admin, member.id, 'admin');
    const res = await request(app)
      .post('/api/v1/auth/logout')
      .set('Origin', TEST_WEB_ORIGIN)
      .set('Cookie', member.cookie);
    expect(res.status).toBe(204);
  });
});
