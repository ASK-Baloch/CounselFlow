import { Types } from 'mongoose';
import {
  ConversationModel,
  DocumentModel,
  JobModel,
  MessageModel,
  PasswordResetTokenModel,
  SessionModel,
  UserModel,
  WorkspaceModel,
} from '../models/index.js';

/**
 * CLAUDE.md §7: manual and deployment runs against shared services use only accounts ending in
 * this domain, and must delete everything they create. This finds every workspace whose users are
 * all test accounts and removes all of its data, in every store. A workspace with any other user,
 * or with no users at all (nothing to prove it is a test workspace), is never touched.
 */
export const TEST_EMAIL_SUFFIX = '@test.counselflow.local';

/** R2 objects under a key prefix (ADR-008: `workspaces/<id>/...`). */
export interface PrefixStore {
  countPrefix(prefix: string): Promise<number>;
  deletePrefix(prefix: string): Promise<number>;
}

/** Pinecone namespaces (one per workspace, ADR-009). */
export interface NamespaceStore {
  /** Vectors in the namespace, or null when it does not exist. */
  vectorCount(namespace: string): Promise<number | null>;
  deleteNamespace(namespace: string): Promise<void>;
}

export interface WorkspaceCounts {
  users: number;
  sessions: number;
  passwordResetTokens: number;
  documents: number;
  jobs: number;
  conversations: number;
  messages: number;
  r2Objects: number;
  vectors: number | null;
}

export interface TestWorkspace {
  workspaceId: string;
  emails: string[];
  counts: WorkspaceCounts;
}

export interface CleanupReport {
  testWorkspaces: TestWorkspace[];
  /** Workspaces left alone because a user is not a test account. */
  skippedWithRealUsers: number;
  /** Workspaces left alone because they have no users to check. */
  skippedWithoutUsers: number;
  deleted: boolean;
}

export function isTestEmail(email: string): boolean {
  return email.toLowerCase().endsWith(TEST_EMAIL_SUFFIX);
}

export function workspacePrefix(workspaceId: string): string {
  return `workspaces/${workspaceId}/`;
}

async function usersOf(workspaceId: Types.ObjectId) {
  return UserModel.find({ workspaceId }, { email: 1 }).lean();
}

/** True only if the workspace has users and every one of them is a test account. */
async function isTestWorkspace(workspaceId: Types.ObjectId): Promise<boolean> {
  const users = await usersOf(workspaceId);
  return users.length > 0 && users.every((u) => isTestEmail(u.email));
}

async function countsFor(
  workspaceId: Types.ObjectId,
  r2: PrefixStore,
  vectors: NamespaceStore,
): Promise<WorkspaceCounts> {
  const userIds = (await usersOf(workspaceId)).map((u) => u._id);
  const conversationIds = await ConversationModel.distinct('_id', { workspaceId });
  const id = workspaceId.toString();
  return {
    users: userIds.length,
    sessions: await SessionModel.countDocuments({ userId: { $in: userIds } }),
    passwordResetTokens: await PasswordResetTokenModel.countDocuments({ userId: { $in: userIds } }),
    documents: await DocumentModel.countDocuments({ workspaceId }),
    jobs: await JobModel.countDocuments({ workspaceId }),
    conversations: conversationIds.length,
    messages: await MessageModel.countDocuments({ workspaceId }),
    r2Objects: await r2.countPrefix(workspacePrefix(id)),
    vectors: await vectors.vectorCount(id),
  };
}

/** Vectors and files first, then records, so a failure part-way leaves the workspace findable. */
async function deleteWorkspace(
  workspaceId: Types.ObjectId,
  r2: PrefixStore,
  vectors: NamespaceStore,
): Promise<void> {
  // Checked again right before deleting: a real user may have joined since the scan.
  if (!(await isTestWorkspace(workspaceId))) {
    throw new Error(`Workspace ${workspaceId.toString()} is no longer test-only; not deleted`);
  }
  const id = workspaceId.toString();
  await vectors.deleteNamespace(id);
  await r2.deletePrefix(workspacePrefix(id));
  const userIds = (await usersOf(workspaceId)).map((u) => u._id);
  await MessageModel.deleteMany({ workspaceId });
  await ConversationModel.deleteMany({ workspaceId });
  await JobModel.deleteMany({ workspaceId });
  await DocumentModel.deleteMany({ workspaceId });
  await SessionModel.deleteMany({ userId: { $in: userIds } });
  await PasswordResetTokenModel.deleteMany({ userId: { $in: userIds } });
  await UserModel.deleteMany({ workspaceId });
  await WorkspaceModel.deleteOne({ _id: workspaceId });
}

/** Dry run unless `confirm`: the report lists what would be (or was) deleted. */
export async function cleanupTestData(
  r2: PrefixStore,
  vectors: NamespaceStore,
  { confirm }: { confirm: boolean },
): Promise<CleanupReport> {
  const report: CleanupReport = {
    testWorkspaces: [],
    skippedWithRealUsers: 0,
    skippedWithoutUsers: 0,
    deleted: false,
  };
  const workspaces = await WorkspaceModel.find({}, { _id: 1 }).lean();
  for (const { _id } of workspaces) {
    const workspaceId = new Types.ObjectId(_id.toString());
    const users = await usersOf(workspaceId);
    if (users.length === 0) {
      report.skippedWithoutUsers += 1;
      continue;
    }
    if (!users.every((u) => isTestEmail(u.email))) {
      report.skippedWithRealUsers += 1;
      continue;
    }
    report.testWorkspaces.push({
      workspaceId: workspaceId.toString(),
      emails: users.map((u) => u.email).sort(),
      counts: await countsFor(workspaceId, r2, vectors),
    });
  }
  if (confirm) {
    for (const workspace of report.testWorkspaces) {
      await deleteWorkspace(new Types.ObjectId(workspace.workspaceId), r2, vectors);
    }
    report.deleted = true;
  }
  return report;
}
