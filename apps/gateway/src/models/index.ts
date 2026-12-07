import { ConversationModel } from './conversation.model.js';
import { DocumentModel } from './document.model.js';
import { JobModel } from './job.model.js';
import { MessageModel } from './message.model.js';
import { PasswordResetTokenModel } from './passwordResetToken.model.js';
import { SessionModel } from './session.model.js';
import { UserModel } from './user.model.js';
import { WorkspaceModel } from './workspace.model.js';

export * from './conversation.model.js';
export * from './document.model.js';
export * from './job.model.js';
export * from './message.model.js';
export * from './passwordResetToken.model.js';
export * from './session.model.js';
export * from './user.model.js';
export * from './workspace.model.js';

const ALL_MODELS = [
  WorkspaceModel,
  UserModel,
  SessionModel,
  PasswordResetTokenModel,
  DocumentModel,
  JobModel,
  ConversationModel,
  MessageModel,
];

// Creates each collection (if missing) and any missing indexes declared on the models.
// Collections are created up front because multi-document transactions (registration) should
// not be the first write to a collection. Nothing is ever dropped: a stray index added by hand
// in Atlas is left alone rather than deleted.
export async function ensureIndexes(): Promise<void> {
  await Promise.all(
    ALL_MODELS.map(async (m) => {
      await m.createCollection();
      await m.createIndexes();
    }),
  );
}
