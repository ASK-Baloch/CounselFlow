import type { RequestHandler, Response } from 'express';
import { Types } from 'mongoose';
import { getAuthContext } from '../auth/requireAuth.js';

/**
 * The caller's workspace, taken from the verified access token (claim `wid`). Workspace-scoped
 * repository functions require one, so a query cannot be written without a tenant filter.
 */
export interface WorkspaceScope {
  readonly workspaceId: Types.ObjectId;
}

/** Mount after requireAuth: derives the workspace scope for the rest of the request. */
export const workspaceScope: RequestHandler = (_req, res, next) => {
  const scope: WorkspaceScope = {
    workspaceId: new Types.ObjectId(getAuthContext(res).workspaceId),
  };
  res.locals.scope = scope;
  next();
};

export function getWorkspaceScope(res: Response): WorkspaceScope {
  const scope = (res.locals as { scope?: WorkspaceScope }).scope;
  if (!scope) throw new Error('getWorkspaceScope called on a route without workspaceScope');
  return scope;
}
