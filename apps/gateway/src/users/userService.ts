import type { ChangeRoleResponse } from '@counselflow/shared';
import mongoose, { Types } from 'mongoose';
import type { UserRole } from '../models/index.js';
import { toPublicUser } from '../auth/serializers.js';
import { revokeUserSessions } from '../auth/sessions.js';
import { HttpError } from '../lib/httpError.js';
import { lockWorkspaceForUpdate } from '../workspaces/workspaceRepository.js';
import type { WorkspaceScope } from '../workspaces/workspaceScope.js';
import { countActiveAdmins, findUserInWorkspace, setUserRole } from './userRepository.js';

const OBJECT_ID_PATTERN = /^[a-f0-9]{24}$/;

function userNotFound(): HttpError {
  return new HttpError(404, 'NOT_FOUND', 'User not found.');
}

export class UserService {
  constructor(private readonly now: () => Date) {}

  /**
   * SRS-07: an administrator changes a user's role within their own workspace.
   * - A user in another workspace is reported as not found (404), never as forbidden.
   * - The workspace must keep at least one active administrator; this also applies when an
   *   administrator changes their own role.
   * - A real change revokes all of that user's sessions, so the new role applies immediately.
   */
  async changeRole(
    scope: WorkspaceScope,
    targetUserId: string,
    role: UserRole,
  ): Promise<ChangeRoleResponse> {
    // A malformed id cannot match any user; answer exactly as for a missing one.
    if (!OBJECT_ID_PATTERN.test(targetUserId)) throw userNotFound();
    const targetId = new Types.ObjectId(targetUserId);
    const now = this.now();

    const dbSession = await mongoose.startSession();
    try {
      return await dbSession.withTransaction(async () => {
        await lockWorkspaceForUpdate(scope, dbSession, now);

        const target = await findUserInWorkspace(scope, targetId, dbSession);
        if (!target) throw userNotFound();
        if (target.role === role) return { user: toPublicUser(target) };

        if (target.role === 'admin' && role === 'standard') {
          const otherAdmins = await countActiveAdmins(scope, dbSession, target._id);
          if (otherAdmins === 0) {
            throw new HttpError(
              409,
              'LAST_ADMIN_REQUIRED',
              'A workspace must keep at least one administrator. Make another user an administrator first.',
            );
          }
        }

        await setUserRole(scope, target._id, role, dbSession);
        await revokeUserSessions(target._id, now, dbSession);
        target.role = role;
        return { user: toPublicUser(target) };
      });
    } finally {
      await dbSession.endSession();
    }
  }
}
