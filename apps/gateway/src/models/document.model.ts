import { DOCUMENT_STATUSES, MAX_DOCUMENT_BYTES } from '@counselflow/shared';
import { Schema, model, type HydratedDocument, type InferSchemaType } from 'mongoose';
import { workspaceScopedPlugin } from '../db/workspaceScopedPlugin.js';

const TITLE_MAX_LENGTH = 255;
const FAILURE_REASON_MAX_LENGTH = 500;

// Chapter 3 Figure 3.13 (documents) with deviations C14–C17:
// - status follows SRS-16 plus `uploading`, `failed` and `deleting` (C14, C15, plan D7);
// - only `storagePath` (the R2 object key) is stored, never a URL (C16);
// - `sizeBytes`, `originalFilename`, `failureReason`, `chunkCount`, `uploadedBy` and `updatedAt`
//   are additions; `pageCount` stays null until extraction (C17).
const documentSchema = new Schema(
  {
    workspaceId: { type: Schema.Types.ObjectId, ref: 'Workspace', required: true },
    uploadedBy: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    // Display name (Ch3 `title`); the original filename is kept separately and never reaches
    // the object key (plan D12).
    title: { type: String, required: true, trim: true, maxlength: TITLE_MAX_LENGTH },
    originalFilename: { type: String, required: true, maxlength: TITLE_MAX_LENGTH },
    storagePath: { type: String, required: true },
    sizeBytes: { type: Number, required: true, min: 1, max: MAX_DOCUMENT_BYTES },
    pageCount: { type: Number, default: null, min: 0 },
    chunkCount: { type: Number, default: null, min: 0 },
    status: { type: String, enum: DOCUMENT_STATUSES, required: true, default: 'uploading' },
    failureReason: { type: String, default: null, maxlength: FAILURE_REASON_MAX_LENGTH },
    // Ch3's `uploadedAt`: when the record was created. Declared as a field rather than a renamed
    // `createdAt` timestamp because Mongoose's type inference does not handle the renamed form.
    uploadedAt: { type: Date, required: true, default: () => new Date(), immutable: true },
  },
  {
    collection: 'documents',
    // `updatedAt` is addition C17.
    timestamps: { createdAt: false, updatedAt: true },
  },
);

// Chapter 3 index summary: workspaceId, status. Compound with workspaceId so every scoped query
// (SRS §3.4) can use them: status filters (polling, pending-upload limit) and the newest-first
// library listing (SRS-15, plan D16).
documentSchema.index({ workspaceId: 1, status: 1 });
documentSchema.index({ workspaceId: 1, uploadedAt: -1 });
documentSchema.index({ storagePath: 1 }, { unique: true });

// SRS §3.4: every query on documents must filter by workspaceId (roadmap: from the first commit).
documentSchema.plugin(workspaceScopedPlugin);

export type DocumentRecord = InferSchemaType<typeof documentSchema>;
export type DocumentRecordDocument = HydratedDocument<DocumentRecord>;
export const DocumentModel = model('Document', documentSchema);
