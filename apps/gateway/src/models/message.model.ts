import { ANSWER_STATUSES, MAX_QUESTION_LENGTH, MESSAGE_SENDERS } from '@counselflow/shared';
import { Schema, model, type HydratedDocument, type InferSchemaType } from 'mongoose';
import { workspaceScopedPlugin } from '../db/workspaceScopedPlugin.js';

// An answer is bounded by max_completion_tokens (ADR-012); this cap only stops a runaway value
// from being stored.
const TEXT_CONTENT_MAX_LENGTH = 20_000;
const QUOTE_MAX_LENGTH = 4_000;

// ADR-011: a validated citation. Page numbers and the chunk index are integers (Pinecone returns
// them as floats; the AI service converts them).
const citationSchema = new Schema(
  {
    marker: { type: Number, required: true, min: 1, validate: Number.isInteger },
    documentId: { type: Schema.Types.ObjectId, ref: 'Document', required: true },
    pageStart: { type: Number, required: true, min: 1, validate: Number.isInteger },
    pageEnd: { type: Number, required: true, min: 1, validate: Number.isInteger },
    chunkIndex: { type: Number, required: true, min: 0, validate: Number.isInteger },
    quote: { type: String, required: true, minlength: 1, maxlength: QUOTE_MAX_LENGTH },
    score: { type: Number, required: true },
  },
  { _id: false },
);

// Chapter 3 Figure 3.13 (messages) with deviation C27: `workspaceId` (so the scope plugin applies)
// and `status` (assistant messages only) are added; citations carry page ranges and quotes.
const messageSchema = new Schema(
  {
    workspaceId: { type: Schema.Types.ObjectId, ref: 'Workspace', required: true },
    conversationId: { type: Schema.Types.ObjectId, ref: 'Conversation', required: true },
    sender: { type: String, enum: MESSAGE_SENDERS, required: true },
    textContent: {
      type: String,
      required: true,
      minlength: 1,
      maxlength: TEXT_CONTENT_MAX_LENGTH,
      validate: {
        validator(this: { sender?: string }, value: string) {
          return this.sender !== 'user' || value.length <= MAX_QUESTION_LENGTH;
        },
        message: `a question is at most ${MAX_QUESTION_LENGTH} characters (SRS-25)`,
      },
    },
    status: {
      type: String,
      enum: [...ANSWER_STATUSES, null],
      default: null,
      validate: {
        validator(this: { sender?: string }, value: string | null) {
          return this.sender === 'assistant' ? value !== null : value === null;
        },
        message: 'assistant messages need a status; user messages have none',
      },
    },
    citations: {
      type: [citationSchema],
      default: [],
      validate: {
        validator(this: { sender?: string }, value: unknown[]) {
          return this.sender === 'assistant' || value.length === 0;
        },
        message: 'only assistant messages carry citations',
      },
    },
    timestamp: { type: Date, required: true, default: () => new Date(), immutable: true },
  },
  { collection: 'messages' },
);

// Chapter 3 index summary: conversationId, timestamp; compound with workspaceId for scoped
// queries (C27). Serves the history window, the transcript and the deletion cascade.
messageSchema.index({ workspaceId: 1, conversationId: 1, timestamp: 1 });

// SRS §3.4: every query must filter by workspaceId.
messageSchema.plugin(workspaceScopedPlugin);

export type MessageRecord = InferSchemaType<typeof messageSchema>;
export type MessageRecordDocument = HydratedDocument<MessageRecord>;
export const MessageModel = model('Message', messageSchema);
