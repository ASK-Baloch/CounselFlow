import { DELETE_FAILED_MESSAGE, type DocumentStatus } from '@counselflow/shared';
import type { Types } from 'mongoose';
import type { Logger } from 'pino';
import { AiServiceError, type AiClient, type ProgressEvent } from '../ai/aiClient.js';
import { ConversationModel, DocumentModel, JobModel, MessageModel } from '../models/index.js';
import type { DocumentStorage } from '../storage/documentStorage.js';

/** Statuses an ingestion run may move between; anything else (e.g. `deleting`) stops it. */
const INGESTING: DocumentStatus[] = ['uploaded', 'extracting', 'chunking', 'embedding', 'indexing'];

// Shown when every attempt failed for a reason that is not the document's fault (UC-06 alt 1).
export const PROCESSING_FAILED_MESSAGE =
  'Processing failed after several attempts. Please try again later.';

export interface IngestionConfig {
  /** Lifetime of the presigned GET handed to the AI service (C16). */
  fileUrlTtlSeconds: number;
}

interface DocumentRef {
  workspaceId: Types.ObjectId;
  documentId: Types.ObjectId;
}

/**
 * UC-06 and SRS-17 as run by the worker (plan D1, D7): drives the AI service's ingestion and
 * mirrors its progress into the SRS-16 statuses, and removes deleted documents everywhere.
 */
export class IngestionService {
  constructor(
    private readonly storage: DocumentStorage,
    private readonly ai: AiClient,
    private readonly config: IngestionConfig,
    private readonly logger: Logger,
  ) {}

  /**
   * Handler for `ingest`. A permanent failure (the document itself is unusable) ends in `failed`
   * with the reason; a transient one throws, so the job is retried with backoff.
   */
  async ingest({ workspaceId, documentId }: DocumentRef): Promise<void> {
    const log = this.logger.child({ documentId: documentId.toString() });
    const document = await DocumentModel.findOne({ _id: documentId, workspaceId });
    if (!document || !INGESTING.includes(document.status)) {
      log.info({ status: document?.status ?? null }, 'Ingest skipped: document not awaiting it');
      return;
    }

    const fileUrl = await this.storage.presignDownload(
      document.storagePath,
      this.config.fileUrlTtlSeconds,
    );
    const ref = { workspaceId, documentId };
    const result = await this.ai.ingest(
      { workspaceId: workspaceId.toString(), documentId: documentId.toString(), fileUrl },
      (event) => this.recordProgress(ref, event),
    );

    if (result.type === 'error') {
      if (result.retryable) throw new AiServiceError(`${result.code}: ${result.message}`);
      await this.markFailed(ref, result.message);
      log.info({ code: result.code }, 'Ingest failed permanently');
      return;
    }

    const ready = await this.updateIfIngesting(ref, {
      status: 'ready',
      pageCount: result.pageCount,
      chunkCount: result.chunkCount,
      failureReason: null,
    });
    if (!ready) {
      // Deleted while it was being indexed: the deletion job may already have run, so the
      // vectors just written would be orphaned. Remove them.
      await this.ai.deleteVectors(workspaceId.toString(), documentId.toString());
      log.info('Document left ingestion while it ran; its vectors were removed');
      return;
    }
    // C24: Pinecone's token usage, logged for the Phase 2 exit check.
    log.info(
      {
        pageCount: result.pageCount,
        chunkCount: result.chunkCount,
        embedTokens: result.embedTokens,
        maxChunkTokens: result.maxChunkTokens,
      },
      'Document ready',
    );
  }

  /** `onDead` for `ingest`: every attempt failed (UC-06 alt 1). */
  async markFailed(ref: DocumentRef, reason = PROCESSING_FAILED_MESSAGE): Promise<void> {
    await this.updateIfIngesting(ref, { status: 'failed', failureReason: reason });
  }

  /** `onDead` for `delete-document`: shown in the library; deleting again retries (2026-12-05). */
  async markDeleteFailed({ workspaceId, documentId }: DocumentRef): Promise<void> {
    await DocumentModel.updateOne(
      { _id: documentId, workspaceId, status: 'deleting' },
      { $set: { status: 'delete_failed', failureReason: DELETE_FAILED_MESSAGE } },
    );
    this.logger.error({ documentId: documentId.toString() }, 'Document deletion failed');
  }

  /**
   * Handler for `delete-document` (plan D7): vectors, then the file, then the record. Each step
   * is idempotent, so a retry after a partial run finishes the job.
   */
  async deleteDocument({ workspaceId, documentId }: DocumentRef): Promise<void> {
    const document = await DocumentModel.findOne({ _id: documentId, workspaceId });
    if (!document) return;
    if (document.status !== 'deleting') {
      this.logger.warn({ documentId: documentId.toString() }, 'Delete skipped: not deleting');
      return;
    }
    await this.ai.deleteVectors(workspaceId.toString(), documentId.toString());
    await this.storage.delete(document.storagePath);
    // SRS-17 / plan D11: the document's conversations and their messages go with it.
    const conversationIds = (await ConversationModel.distinct('_id', {
      workspaceId,
      activeDocumentId: documentId,
    })) as Types.ObjectId[];
    await MessageModel.deleteMany({ workspaceId, conversationId: { $in: conversationIds } });
    await ConversationModel.deleteMany({ workspaceId, activeDocumentId: documentId });
    await DocumentModel.deleteOne({ _id: documentId, workspaceId });
    // The running delete job itself is completed by the worker; only leftovers go.
    await JobModel.deleteMany({ documentId, status: 'queued' });
    this.logger.info({ documentId: documentId.toString() }, 'Document deleted');
  }

  private async recordProgress(ref: DocumentRef, event: ProgressEvent): Promise<void> {
    const update: Record<string, unknown> = { status: event.stage };
    if (event.pageCount != null) update.pageCount = event.pageCount;
    if (event.chunkCount != null) update.chunkCount = event.chunkCount;
    await this.updateIfIngesting(ref, update);
  }

  private async updateIfIngesting(
    { workspaceId, documentId }: DocumentRef,
    update: Record<string, unknown>,
  ): Promise<boolean> {
    const result = await DocumentModel.updateOne(
      { _id: documentId, workspaceId, status: { $in: INGESTING } },
      { $set: update },
    );
    return result.matchedCount === 1;
  }
}
