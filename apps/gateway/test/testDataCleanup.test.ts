import { Types } from 'mongoose';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  cleanupTestData,
  isTestEmail,
  type NamespaceStore,
  type PrefixStore,
} from '../src/maintenance/testDataCleanup.js';
import {
  ConversationModel,
  DocumentModel,
  JobModel,
  MessageModel,
  PasswordResetTokenModel,
  SessionModel,
  UserModel,
  WorkspaceModel,
} from '../src/models/index.js';
import { documentObjectKey } from '../src/storage/documentStorage.js';
import {
  TEST_DB_STARTUP_TIMEOUT_MS,
  clearTestDatabase,
  startTestDatabase,
  stopTestDatabase,
} from './testDatabase.js';

/** In-memory R2 keys and Pinecone namespaces. */
class FakeStores implements PrefixStore, NamespaceStore {
  keys = new Set<string>();
  namespaces = new Map<string, number>();
  deletedPrefixes: string[] = [];
  deletedNamespaces: string[] = [];

  async countPrefix(prefix: string) {
    return [...this.keys].filter((k) => k.startsWith(prefix)).length;
  }

  async deletePrefix(prefix: string) {
    this.deletedPrefixes.push(prefix);
    const doomed = [...this.keys].filter((k) => k.startsWith(prefix));
    for (const k of doomed) this.keys.delete(k);
    return doomed.length;
  }

  async vectorCount(namespace: string) {
    return this.namespaces.get(namespace) ?? null;
  }

  async deleteNamespace(namespace: string) {
    this.deletedNamespaces.push(namespace);
    this.namespaces.delete(namespace);
  }
}

beforeAll(startTestDatabase, TEST_DB_STARTUP_TIMEOUT_MS);
afterAll(stopTestDatabase);
beforeEach(clearTestDatabase);

let seq = 0;
/** A workspace with the given users and one of everything else. */
async function seedWorkspace(stores: FakeStores, emails: string[]) {
  const workspace = await WorkspaceModel.create({ firmName: `Firm ${(seq += 1)}` });
  const workspaceId = workspace._id;
  const id = workspaceId.toString();
  const users = [];
  for (const email of emails) {
    users.push(
      await UserModel.create({
        workspaceId,
        fullName: email,
        email,
        passwordHash: 'x',
        role: users.length === 0 ? 'admin' : 'standard',
      }),
    );
  }
  for (const user of users) {
    await SessionModel.create({
      userId: user._id,
      familyId: new Types.ObjectId().toString(),
      tokenHash: `hash-${(seq += 1)}`,
      expiresAt: new Date(Date.now() + 60_000),
      absoluteExpiresAt: new Date(Date.now() + 120_000),
    });
  }
  const documentId = new Types.ObjectId();
  const storagePath = documentObjectKey(id, documentId.toString());
  await DocumentModel.create({
    _id: documentId,
    workspaceId,
    uploadedBy: users[0]?._id ?? new Types.ObjectId(),
    title: 'Lease',
    originalFilename: 'Lease.pdf',
    storagePath,
    sizeBytes: 100,
    status: 'ready',
  });
  await JobModel.create({ type: 'ingest', workspaceId, documentId, status: 'succeeded' });
  const conversation = await ConversationModel.create({
    workspaceId,
    userId: users[0]?._id ?? new Types.ObjectId(),
    activeDocumentId: documentId,
  });
  await MessageModel.create({
    workspaceId,
    conversationId: conversation._id,
    sender: 'user',
    textContent: 'Who are the parties?',
  });
  stores.keys.add(storagePath);
  stores.namespaces.set(id, 19);
  return { workspaceId, id, userIds: users.map((u) => u._id) };
}

async function remaining(workspaceId: Types.ObjectId, userIds: Types.ObjectId[]) {
  return {
    workspace: await WorkspaceModel.countDocuments({ _id: workspaceId }),
    users: await UserModel.countDocuments({ workspaceId }),
    sessions: await SessionModel.countDocuments({ userId: { $in: userIds } }),
    documents: await DocumentModel.countDocuments({ workspaceId }),
    jobs: await JobModel.countDocuments({ workspaceId }),
    conversations: await ConversationModel.countDocuments({ workspaceId }),
    messages: await MessageModel.countDocuments({ workspaceId }),
  };
}

describe('cleanup:test-data (CLAUDE.md §7)', () => {
  it('recognises only @test.counselflow.local addresses', () => {
    expect(isTestEmail('a@test.counselflow.local')).toBe(true);
    expect(isTestEmail('A@TEST.CounselFlow.Local')).toBe(true);
    expect(isTestEmail('a@counselflow.local')).toBe(false);
    expect(isTestEmail('a@test.counselflow.local.evil.com')).toBe(false);
    expect(isTestEmail('test.counselflow.local@gmail.com')).toBe(false);
  });

  it('dry run reports a test workspace’s data and deletes nothing', async () => {
    const stores = new FakeStores();
    const test = await seedWorkspace(stores, ['a@test.counselflow.local']);
    const before = await remaining(test.workspaceId, test.userIds);

    const report = await cleanupTestData(stores, stores, { confirm: false });

    expect(report.deleted).toBe(false);
    expect(report.testWorkspaces).toHaveLength(1);
    expect(report.testWorkspaces[0]).toMatchObject({
      workspaceId: test.id,
      emails: ['a@test.counselflow.local'],
      counts: { users: 1, documents: 1, conversations: 1, messages: 1, r2Objects: 1, vectors: 19 },
    });
    expect(await remaining(test.workspaceId, test.userIds)).toEqual(before);
    expect(stores.deletedPrefixes).toEqual([]);
    expect(stores.deletedNamespaces).toEqual([]);
  });

  it('with --confirm removes a test workspace from every store and leaves the others alone', async () => {
    const stores = new FakeStores();
    const test = await seedWorkspace(stores, [
      'a@test.counselflow.local',
      'b@test.counselflow.local',
    ]);
    const mixed = await seedWorkspace(stores, ['c@test.counselflow.local', 'owner@firm.example']);
    const real = await seedWorkspace(stores, ['partner@firm.example']);
    const empty = await WorkspaceModel.create({ firmName: 'No users' });
    const mixedBefore = await remaining(mixed.workspaceId, mixed.userIds);
    const realBefore = await remaining(real.workspaceId, real.userIds);

    const report = await cleanupTestData(stores, stores, { confirm: true });

    expect(report).toMatchObject({
      deleted: true,
      skippedWithRealUsers: 2,
      skippedWithoutUsers: 1,
    });
    expect(report.testWorkspaces.map((w) => w.workspaceId)).toEqual([test.id]);
    expect(await remaining(test.workspaceId, test.userIds)).toEqual({
      workspace: 0,
      users: 0,
      sessions: 0,
      documents: 0,
      jobs: 0,
      conversations: 0,
      messages: 0,
    });
    expect(stores.deletedNamespaces).toEqual([test.id]);
    expect(stores.deletedPrefixes).toEqual([`workspaces/${test.id}/`]);
    expect(await stores.countPrefix(`workspaces/${mixed.id}/`)).toBe(1);
    expect(stores.namespaces.get(real.id)).toBe(19);
    expect(await remaining(mixed.workspaceId, mixed.userIds)).toEqual(mixedBefore);
    expect(await remaining(real.workspaceId, real.userIds)).toEqual(realBefore);
    expect(await WorkspaceModel.countDocuments({ _id: empty._id })).toBe(1);
  });

  it('removes password reset tokens of test users', async () => {
    const stores = new FakeStores();
    const test = await seedWorkspace(stores, ['a@test.counselflow.local']);
    await PasswordResetTokenModel.create({
      userId: test.userIds[0],
      tokenHash: 'reset-hash',
      expiresAt: new Date(Date.now() + 60_000),
    });
    await cleanupTestData(stores, stores, { confirm: true });
    expect(await PasswordResetTokenModel.countDocuments({ userId: test.userIds[0] })).toBe(0);
  });
});
