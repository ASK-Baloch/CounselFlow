import type { DocumentService } from '../documents/documentService.js';
import type { JobHandlers } from './jobWorker.js';

/**
 * The job handlers this worker runs. `ingest` and `delete-document` are added with the AI
 * service integration in slice 2h; until then those jobs stay queued (the worker only claims
 * types it has a handler for).
 */
export function createJobHandlers(documents: DocumentService): JobHandlers {
  return {
    // C15: remove an upload that was never completed.
    'expire-upload': {
      run: async (job) => {
        await documents.expireUpload(job.workspaceId, job.documentId);
      },
    },
  };
}
