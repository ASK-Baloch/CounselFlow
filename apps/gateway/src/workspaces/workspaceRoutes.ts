import type { CurrentWorkspaceResponse } from '@counselflow/shared';
import { Router, type RequestHandler } from 'express';
import { toPublicWorkspace } from '../auth/serializers.js';
import { HttpError } from '../lib/httpError.js';
import { countWorkspaceUsers, getScopedWorkspace } from './workspaceRepository.js';
import { getWorkspaceScope, workspaceScope } from './workspaceScope.js';

export function workspaceRouter(requireAuth: RequestHandler): Router {
  const router = Router();

  // UC-02 step 8: the workspace summary shown on the dashboard. "current" is always the caller's
  // own workspace; there is no route that takes another workspace's id.
  router.get('/current', requireAuth, workspaceScope, async (_req, res) => {
    const scope = getWorkspaceScope(res);
    const workspace = await getScopedWorkspace(scope);
    if (!workspace) throw new HttpError(404, 'NOT_FOUND', 'Workspace not found.');
    const body: CurrentWorkspaceResponse = {
      workspace: toPublicWorkspace(workspace),
      userCount: await countWorkspaceUsers(scope),
    };
    res.json(body);
  });

  return router;
}
