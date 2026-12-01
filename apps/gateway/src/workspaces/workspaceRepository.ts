import type { ClientSession, Types } from 'mongoose';
import { UserModel, WorkspaceModel, type WorkspaceDocument } from '../models/index.js';
import type { WorkspaceScope } from './workspaceScope.js';

/**
 * Login and refresh only: loads the workspace named on an already-authenticated user record,
 * before any request scope exists. Everything else uses getScopedWorkspace.
 */
export function findWorkspaceById(
  workspaceId: Types.ObjectId | string,
): Promise<WorkspaceDocument | null> {
  return WorkspaceModel.findById(workspaceId).exec();
}

/** The caller's own workspace; there is no way to name another one. */
export function getScopedWorkspace(scope: WorkspaceScope): Promise<WorkspaceDocument | null> {
  return WorkspaceModel.findById(scope.workspaceId).exec();
}

export function countWorkspaceUsers(scope: WorkspaceScope): Promise<number> {
  return UserModel.countDocuments({ workspaceId: scope.workspaceId }).exec();
}

/**
 * Bumps the workspace document inside a transaction. Two transactions that both do this conflict
 * on the same document, so MongoDB retries one of them; that serialises role changes within a
 * workspace and stops two admins demoting each other at the same moment (write skew).
 */
export async function lockWorkspaceForUpdate(
  scope: WorkspaceScope,
  session: ClientSession,
  now: Date,
): Promise<void> {
  await WorkspaceModel.updateOne(
    { _id: scope.workspaceId },
    { $set: { updatedAt: now } },
    { session, timestamps: false },
  ).exec();
}
