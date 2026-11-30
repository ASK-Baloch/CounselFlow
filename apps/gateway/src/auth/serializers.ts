import type { PublicUser, PublicWorkspace } from '@counselflow/shared';
import type { UserDocument, WorkspaceDocument } from '../models/index.js';

export function toPublicUser(user: UserDocument): PublicUser {
  return {
    id: user._id.toString(),
    workspaceId: user.workspaceId.toString(),
    fullName: user.fullName,
    email: user.email,
    role: user.role,
    status: user.status,
    lastLoginAt: user.lastLoginAt ? user.lastLoginAt.toISOString() : null,
    createdAt: user.createdAt.toISOString(),
  };
}

export function toPublicWorkspace(workspace: WorkspaceDocument): PublicWorkspace {
  return {
    id: workspace._id.toString(),
    firmName: workspace.firmName,
    subscriptionTier: workspace.subscriptionTier,
  };
}
