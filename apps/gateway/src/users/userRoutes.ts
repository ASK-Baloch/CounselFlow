import { changeRoleRequestSchema } from '@counselflow/shared';
import { Router, type RequestHandler } from 'express';
import { requireRole } from '../auth/requireRole.js';
import { validateBody } from '../middleware/validateBody.js';
import { getWorkspaceScope, workspaceScope } from '../workspaces/workspaceScope.js';
import type { UserService } from './userService.js';

export function userRouter(service: UserService, requireAuth: RequestHandler): Router {
  const router = Router();

  // SRS-07: administrators update role assignments, within their own workspace only.
  router.patch(
    '/:id/role',
    requireAuth,
    workspaceScope,
    requireRole('admin'),
    validateBody(changeRoleRequestSchema),
    async (req, res) => {
      const { role } = changeRoleRequestSchema.parse(req.body);
      const id = typeof req.params.id === 'string' ? req.params.id : '';
      res.json(await service.changeRole(getWorkspaceScope(res), id, role));
    },
  );

  return router;
}
