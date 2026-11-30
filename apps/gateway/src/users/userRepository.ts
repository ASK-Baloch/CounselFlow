import type { ClientSession, Types } from 'mongoose';
import { UserModel, type UserDocument, type UserRole } from '../models/index.js';
import type { WorkspaceScope } from '../workspaces/workspaceScope.js';

// Workspace-scoped user access: every function takes the caller's scope and filters by it, so a
// user in workspace A can never read or change a user in workspace B (SRS §3.4).

export function findUserInWorkspace(
  scope: WorkspaceScope,
  userId: Types.ObjectId,
  session?: ClientSession,
): Promise<UserDocument | null> {
  return UserModel.findOne({ _id: userId, workspaceId: scope.workspaceId })
    .session(session ?? null)
    .exec();
}

/** Active administrators in the workspace, optionally ignoring one user. */
export function countActiveAdmins(
  scope: WorkspaceScope,
  session: ClientSession,
  excludingUserId?: Types.ObjectId,
): Promise<number> {
  return UserModel.countDocuments({
    workspaceId: scope.workspaceId,
    role: 'admin',
    status: 'active',
    ...(excludingUserId ? { _id: { $ne: excludingUserId } } : {}),
  })
    .session(session)
    .exec();
}

export async function setUserRole(
  scope: WorkspaceScope,
  userId: Types.ObjectId,
  role: UserRole,
  session: ClientSession,
): Promise<void> {
  await UserModel.updateOne(
    { _id: userId, workspaceId: scope.workspaceId },
    { $set: { role } },
    { session },
  ).exec();
}
