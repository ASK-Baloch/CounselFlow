import type { DocumentService } from '../documents/documentService.js';
import type { IngestionService } from '../documents/ingestionService.js';
import type { JobHandlers } from './jobWorker.js';

/** The job handlers this worker runs (ADR-009). */
export function createJobHandlers(
  documents: DocumentService,
  ingestion: IngestionService,
): JobHandlers {
  return {
    // C15: remove an upload that was never completed.
    'expire-upload': {
      run: async (job) => {
        await documents.expireUpload(job.workspaceId, job.documentId);
      },
    },
    // UC-06: extraction to indexing in the AI service; every attempt failed → `failed`.
    ingest: {
      run: (job) => ingestion.ingest(job),
      onDead: (job) => ingestion.markFailed(job),
    },
    // SRS-17 / plan D7: vectors, file, then record.
    'delete-document': {
      run: (job) => ingestion.deleteDocument(job),
      onDead: (job) => ingestion.markDeleteFailed(job),
    },
  };
}
