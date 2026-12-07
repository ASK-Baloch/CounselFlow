import {
  FILE_TOO_LARGE_MESSAGE,
  INVALID_FILE_TYPE_MESSAGE,
  MAX_DOCUMENT_BYTES,
  PDF_CONTENT_TYPE,
  PDF_MAGIC_BYTES,
  UPLOAD_INCOMPLETE_MESSAGE,
  type CreateUploadRequest,
  type DocumentStatus,
  type ListDocumentsQuery,
} from '@counselflow/shared';
import mongoose, { Types } from 'mongoose';
import type { Logger } from 'pino';
import { HttpError } from '../lib/httpError.js';
import {
  DocumentModel,
  JobModel,
  type DocumentRecordDocument,
  type JobType,
  type UserRole,
} from '../models/index.js';
import {
  documentObjectKey,
  type DocumentStorage,
  type PresignedUpload,
} from '../storage/documentStorage.js';
import type { WorkspaceScope } from '../workspaces/workspaceScope.js';

export interface DocumentServiceConfig {
  uploadUrlTtlSeconds: number;
  uploadExpirySeconds: number;
  maxPendingUploads: number;
  downloadUrlTtlSeconds: number;
}

export interface DocumentActor {
  userId: string;
  role: UserRole;
}

const PDF_EXTENSION = /\.pdf$/i;

// API sort names → stored fields (SRS-15: name, upload date, status, page count). Status sorts by
// pipeline order via the derived `statusRank`.
const SORT_FIELD: Record<ListDocumentsQuery['sort'], string> = {
  name: 'title',
  uploadedAt: 'uploadedAt',
  status: 'statusRank',
  pageCount: 'pageCount',
};
// Names sort as people expect ("apple" before "Banana").
const CASE_INSENSITIVE = { locale: 'en', strength: 2 };
const REPROCESSABLE = new Set<DocumentStatus>(['ready', 'failed']);
// Documents on their way out: listed, but no file or reprocessing (the file may already be gone).
const LEAVING = new Set<DocumentStatus>(['deleting', 'delete_failed']);

function notFound(): HttpError {
  return new HttpError(404, 'NOT_FOUND', 'Document not found.');
}

/** UC-05: presigned upload, server-side validation at completion, and abandoned-upload cleanup. */
export class DocumentService {
  constructor(
    private readonly storage: DocumentStorage,
    private readonly config: DocumentServiceConfig,
    private readonly logger: Logger,
    private readonly now: () => Date = () => new Date(),
  ) {}

  /**
   * UC-05 steps 2–4 (C15): creates the record in `uploading` and a delayed `expire-upload` job
   * together, then issues a presigned PUT that signs the type and declared size (ADR-008).
   */
  async createUpload(
    scope: WorkspaceScope,
    userId: string,
    input: CreateUploadRequest,
  ): Promise<{ document: DocumentRecordDocument; upload: PresignedUpload }> {
    const uploadedBy = new Types.ObjectId(userId);
    // Plan D8. Count-then-insert is not atomic, so two simultaneous requests can exceed the cap
    // by one; acceptable for an abuse limit.
    const pending = await DocumentModel.countDocuments({
      workspaceId: scope.workspaceId,
      uploadedBy,
      status: 'uploading',
    });
    if (pending >= this.config.maxPendingUploads) {
      throw new HttpError(
        429,
        'RATE_LIMITED',
        'Too many uploads in progress. Finish or wait for them before starting another.',
      );
    }

    const documentId = new Types.ObjectId();
    const storagePath = documentObjectKey(scope.workspaceId.toString(), documentId.toString());
    const now = this.now();
    const dbSession = await mongoose.startSession();
    let document: DocumentRecordDocument | undefined;
    try {
      await dbSession.withTransaction(async () => {
        [document] = await DocumentModel.create(
          [
            {
              _id: documentId,
              workspaceId: scope.workspaceId,
              uploadedBy,
              title: input.filename.replace(PDF_EXTENSION, '') || input.filename,
              originalFilename: input.filename,
              storagePath,
              sizeBytes: input.sizeBytes,
              uploadedAt: now,
            },
          ],
          { session: dbSession },
        );
        await JobModel.create(
          [
            {
              type: 'expire-upload',
              workspaceId: scope.workspaceId,
              documentId,
              runAfter: new Date(now.getTime() + this.config.uploadExpirySeconds * 1000),
            },
          ],
          { session: dbSession },
        );
      });
    } finally {
      await dbSession.endSession();
    }
    if (!document) throw new Error('document was not created');

    const upload = await this.storage.presignUpload(storagePath, {
      contentType: PDF_CONTENT_TYPE,
      contentLength: input.sizeBytes,
      expiresInSeconds: this.config.uploadUrlTtlSeconds,
    });
    this.logger.info({ documentId: documentId.toString() }, 'Upload URL issued');
    return { document, upload };
  }

  /**
   * UC-05 steps 5–8 (C23): checks the stored object itself, then marks it `uploaded` and
   * enqueues ingestion in one transaction. Repeating the call after success is a no-op.
   */
  async completeUpload(
    scope: WorkspaceScope,
    userId: string,
    documentId: string,
  ): Promise<DocumentRecordDocument> {
    if (!Types.ObjectId.isValid(documentId)) throw notFound();
    const filter = {
      _id: new Types.ObjectId(documentId),
      workspaceId: scope.workspaceId,
      uploadedBy: new Types.ObjectId(userId),
    };
    const document = await DocumentModel.findOne(filter);
    if (!document) throw notFound();
    if (document.status !== 'uploading') return document;

    const stored = await this.storage.head(document.storagePath);
    if (!stored) {
      await this.discard(document, 'not uploaded');
      throw new HttpError(400, 'VALIDATION_ERROR', UPLOAD_INCOMPLETE_MESSAGE);
    }
    if (stored.sizeBytes > MAX_DOCUMENT_BYTES) {
      await this.discard(document, 'too large');
      throw new HttpError(413, 'FILE_TOO_LARGE', FILE_TOO_LARGE_MESSAGE);
    }
    const prefix = await this.storage.readPrefix(document.storagePath, PDF_MAGIC_BYTES.length);
    if (Buffer.from(prefix).toString('latin1') !== PDF_MAGIC_BYTES) {
      await this.discard(document, 'not a PDF');
      throw new HttpError(400, 'VALIDATION_ERROR', INVALID_FILE_TYPE_MESSAGE);
    }

    const dbSession = await mongoose.startSession();
    let accepted: DocumentRecordDocument | null = null;
    try {
      await dbSession.withTransaction(async () => {
        accepted = await DocumentModel.findOneAndUpdate(
          { ...filter, status: 'uploading' },
          { $set: { status: 'uploaded', sizeBytes: stored.sizeBytes } },
          { returnDocument: 'after', session: dbSession },
        );
        // A concurrent complete already accepted it: nothing more to do.
        if (!accepted) return;
        await JobModel.deleteMany(
          { documentId: document._id, type: 'expire-upload', status: 'queued' },
          { session: dbSession },
        );
        await JobModel.create(
          [
            {
              type: 'ingest',
              workspaceId: scope.workspaceId,
              documentId: document._id,
              runAfter: this.now(),
            },
          ],
          { session: dbSession },
        );
      });
    } finally {
      await dbSession.endSession();
    }
    if (accepted) {
      this.logger.info({ documentId }, 'Upload accepted; ingestion queued');
      return accepted;
    }
    const current = await DocumentModel.findOne(filter);
    if (!current) throw notFound();
    return current;
  }

  /**
   * Handler for the `expire-upload` job (C15; UC-05 alternatives 3–4): removes an upload that was
   * never completed. Anything that moved past `uploading` is left alone.
   */
  async expireUpload(workspaceId: Types.ObjectId, documentId: Types.ObjectId): Promise<boolean> {
    const document = await DocumentModel.findOne({ _id: documentId, workspaceId });
    if (!document || document.status !== 'uploading') return false;
    await this.discard(document, 'upload expired');
    return true;
  }

  /** SRS-15: the workspace library. Uploads still in progress are not part of it. */
  async listDocuments(
    scope: WorkspaceScope,
    query: ListDocumentsQuery,
  ): Promise<{ documents: DocumentRecordDocument[]; total: number }> {
    const filter = { workspaceId: scope.workspaceId, status: { $ne: 'uploading' as const } };
    const direction = query.order === 'asc' ? 1 : -1;
    // _id breaks ties so pages never overlap or skip when sort values are equal.
    const sort = { [SORT_FIELD[query.sort]]: direction, _id: direction } as const;
    const [documents, total] = await Promise.all([
      DocumentModel.find(filter)
        .sort(sort)
        .collation(CASE_INSENSITIVE)
        .skip((query.page - 1) * query.pageSize)
        .limit(query.pageSize),
      DocumentModel.countDocuments(filter),
    ]);
    return { documents, total };
  }

  async getDocument(scope: WorkspaceScope, documentId: string): Promise<DocumentRecordDocument> {
    const document = await this.findInLibrary(scope, documentId);
    if (!document) throw notFound();
    return document;
  }

  /** C16: a short-lived presigned GET for the viewer; nothing permanent is stored. */
  async getDownloadUrl(
    scope: WorkspaceScope,
    documentId: string,
  ): Promise<{ url: string; expiresAt: Date }> {
    const document = await this.findInLibrary(scope, documentId);
    if (!document || LEAVING.has(document.status)) throw notFound();
    const ttl = this.config.downloadUrlTtlSeconds;
    return {
      url: await this.storage.presignDownload(document.storagePath, ttl),
      expiresAt: new Date(this.now().getTime() + ttl * 1000),
    };
  }

  /**
   * SRS-17 / plan D7: marks the document `deleting` and queues the deletion job (vectors, then
   * file, then record) in one transaction. Queued ingestion for it is cancelled. Idempotent.
   * Only the uploader or a workspace admin may delete (SRS-17 with SRS-06; deviations
   * clarification); any member may reprocess.
   */
  async requestDeletion(
    scope: WorkspaceScope,
    actor: DocumentActor,
    documentId: string,
  ): Promise<DocumentRecordDocument> {
    const document = await this.findInLibrary(scope, documentId);
    if (!document) throw notFound();
    if (actor.role !== 'admin' && !document.uploadedBy.equals(actor.userId)) {
      throw new HttpError(403, 'FORBIDDEN', 'Only the uploader or an administrator can delete it.');
    }
    if (document.status === 'deleting') return document;
    // From `delete_failed` this is the user's retry: a fresh deletion job.
    return this.transitionWithJob(
      document,
      { status: 'deleting', failureReason: null },
      'delete-document',
      ['ingest'],
    );
  }

  /**
   * Plan D15 / C22: the Retry action. Re-runs ingestion, which deletes the old vectors first.
   * Only a finished document (ready or failed) can be reprocessed; one still processing is
   * returned unchanged, since its ingestion is already queued or running.
   */
  async reprocess(scope: WorkspaceScope, documentId: string): Promise<DocumentRecordDocument> {
    const document = await this.findInLibrary(scope, documentId);
    if (!document || LEAVING.has(document.status)) throw notFound();
    if (!REPROCESSABLE.has(document.status)) return document;
    return this.transitionWithJob(
      document,
      { status: 'uploaded', failureReason: null, chunkCount: null },
      'ingest',
      [],
    );
  }

  private async findInLibrary(
    scope: WorkspaceScope,
    documentId: string,
  ): Promise<DocumentRecordDocument | null> {
    if (!Types.ObjectId.isValid(documentId)) return null;
    return DocumentModel.findOne({
      _id: new Types.ObjectId(documentId),
      workspaceId: scope.workspaceId,
      status: { $ne: 'uploading' },
    });
  }

  // Applies the update only if the status has not changed since it was read, and creates the job
  // in the same transaction; a concurrent change wins and its result is returned instead.
  private async transitionWithJob(
    document: DocumentRecordDocument,
    update: Record<string, unknown>,
    jobType: JobType,
    cancelQueued: JobType[],
  ): Promise<DocumentRecordDocument> {
    const filter = { _id: document._id, workspaceId: document.workspaceId };
    const dbSession = await mongoose.startSession();
    let updated: DocumentRecordDocument | null = null;
    try {
      await dbSession.withTransaction(async () => {
        updated = await DocumentModel.findOneAndUpdate(
          { ...filter, status: document.status },
          { $set: update },
          { returnDocument: 'after', session: dbSession },
        );
        if (!updated) return;
        if (cancelQueued.length > 0) {
          await JobModel.deleteMany(
            { documentId: document._id, type: { $in: cancelQueued }, status: 'queued' },
            { session: dbSession },
          );
        }
        await JobModel.create(
          [
            {
              type: jobType,
              workspaceId: document.workspaceId,
              documentId: document._id,
              runAfter: this.now(),
            },
          ],
          { session: dbSession },
        );
      });
    } finally {
      await dbSession.endSession();
    }
    if (updated) {
      this.logger.info({ documentId: document._id.toString(), jobType }, 'Document job queued');
      return updated;
    }
    const current = await DocumentModel.findOne(filter);
    if (!current) throw notFound();
    return current;
  }

  // Object first, then the record: if the storage delete fails, the record (and its pending
  // expire-upload job) survive, so the cleanup is retried rather than leaving an orphan object.
  private async discard(document: DocumentRecordDocument, reason: string): Promise<void> {
    await this.storage.delete(document.storagePath);
    await DocumentModel.deleteOne({ _id: document._id, workspaceId: document.workspaceId });
    await JobModel.deleteMany({ documentId: document._id, status: 'queued' });
    this.logger.info({ documentId: document._id.toString(), reason }, 'Upload discarded');
  }
}
