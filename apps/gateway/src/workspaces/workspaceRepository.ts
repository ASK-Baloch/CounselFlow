import type { Types } from 'mongoose';
import { WorkspaceModel, type WorkspaceDocument } from '../models/index.js';

// Workspace-scoped data access: every function takes the caller's workspaceId (SRS §3.4).

export function findWorkspaceById(
  workspaceId: Types.ObjectId | string,
): Promise<WorkspaceDocument | null> {
  return WorkspaceModel.findById(workspaceId).exec();
}
