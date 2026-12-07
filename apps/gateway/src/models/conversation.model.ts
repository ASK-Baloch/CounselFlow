import { CONVERSATION_TITLE_MAX_LENGTH } from '@counselflow/shared';
import { Schema, model, type HydratedDocument, type InferSchemaType } from 'mongoose';
import { workspaceScopedPlugin } from '../db/workspaceScopedPlugin.js';

// Chapter 3 Figure 3.13 (conversations) with deviation C27: `createdAt` is added. A conversation
// belongs to one user and one document and is private to that user (Phase 3 plan D8).
const conversationSchema = new Schema(
  {
    workspaceId: { type: Schema.Types.ObjectId, ref: 'Workspace', required: true },
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    activeDocumentId: { type: Schema.Types.ObjectId, ref: 'Document', required: true },
    // The first question, cut to the maximum length; empty until the first answer is saved.
    title: { type: String, default: '', trim: true, maxlength: CONVERSATION_TITLE_MAX_LENGTH },
  },
  { collection: 'conversations', timestamps: true },
);

// Chapter 3 index summary: workspaceId, userId, updatedAt. C27 adds the per-document list
// (newest first) and the document-deletion cascade, which filters by workspaceId and document.
conversationSchema.index({ workspaceId: 1, userId: 1, updatedAt: -1 });
conversationSchema.index({ workspaceId: 1, activeDocumentId: 1, userId: 1, updatedAt: -1 });

// SRS §3.4: every query must filter by workspaceId.
conversationSchema.plugin(workspaceScopedPlugin);

export type ConversationRecord = InferSchemaType<typeof conversationSchema>;
export type ConversationRecordDocument = HydratedDocument<ConversationRecord>;
export const ConversationModel = model('Conversation', conversationSchema);
