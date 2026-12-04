import {
  FILE_TOO_LARGE_MESSAGE,
  MAX_DOCUMENT_BYTES,
  createUploadRequestSchema,
  type CompleteUploadResponse,
  type CreateUploadRequest,
  type CreateUploadResponse,
  type PublicDocument,
} from '@counselflow/shared';
import { Router, type RequestHandler } from 'express';
import { getAuthContext } from '../auth/requireAuth.js';
import { HttpError } from '../lib/httpError.js';
import { validateBody } from '../middleware/validateBody.js';
import type { DocumentRecordDocument } from '../models/index.js';
import { getWorkspaceScope, workspaceScope } from '../workspaces/workspaceScope.js';
import type { DocumentService } from './documentService.js';

export function toPublicDocument(doc: DocumentRecordDocument): PublicDocument {
  return {
    id: doc._id.toString(),
    title: doc.title,
    originalFilename: doc.originalFilename,
    sizeBytes: doc.sizeBytes,
    pageCount: doc.pageCount ?? null,
    chunkCount: doc.chunkCount ?? null,
    status: doc.status,
    failureReason: doc.failureReason ?? null,
    uploadedAt: doc.uploadedAt.toISOString(),
    updatedAt: (doc.updatedAt ?? doc.uploadedAt).toISOString(),
  };
}

// UC-05: a declared size over the limit gets the same FILE_TOO_LARGE (413) as a stored file
// found too large at completion, so the client maps both to one message.
const rejectDeclaredOversize: RequestHandler = (req, _res, next) => {
  const size = (req.body as { sizeBytes?: unknown } | undefined)?.sizeBytes;
  if (typeof size === 'number' && size > MAX_DOCUMENT_BYTES) {
    next(new HttpError(413, 'FILE_TOO_LARGE', FILE_TOO_LARGE_MESSAGE));
    return;
  }
  next();
};

export function documentRouter(service: DocumentService, requireAuth: RequestHandler): Router {
  const router = Router();
  router.use(requireAuth, workspaceScope);

  // UC-05 steps 2–4: register the upload and hand back a presigned PUT (ADR-008).
  router.post(
    '/uploads',
    rejectDeclaredOversize,
    validateBody(createUploadRequestSchema),
    async (req, res) => {
      const { document, upload } = await service.createUpload(
        getWorkspaceScope(res),
        getAuthContext(res).userId,
        req.body as CreateUploadRequest,
      );
      const body: CreateUploadResponse = {
        document: toPublicDocument(document),
        upload: {
          url: upload.url,
          headers: upload.headers,
          expiresAt: upload.expiresAt.toISOString(),
        },
      };
      res.status(201).json(body);
    },
  );

  // UC-05 steps 5–8: validate the stored file and queue UC-06 (202: processing continues).
  router.post('/:id/complete', async (req, res) => {
    const document = await service.completeUpload(
      getWorkspaceScope(res),
      getAuthContext(res).userId,
      req.params.id,
    );
    const body: CompleteUploadResponse = { document: toPublicDocument(document) };
    res.status(202).json(body);
  });

  return router;
}
