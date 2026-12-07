import {
  FILE_TOO_LARGE_MESSAGE,
  MAX_DOCUMENT_BYTES,
  createUploadRequestSchema,
  listDocumentsQuerySchema,
  type CompleteUploadResponse,
  type CreateUploadRequest,
  type CreateUploadResponse,
  type DocumentFileResponse,
  type DocumentResponse,
  type ListDocumentsQuery,
  type ListDocumentsResponse,
  type PublicDocument,
} from '@counselflow/shared';
import { Router, type RequestHandler } from 'express';
import { getAuthContext } from '../auth/requireAuth.js';
import { HttpError } from '../lib/httpError.js';
import { validateBody } from '../middleware/validateBody.js';
import { getValidQuery, validateQuery } from '../middleware/validateQuery.js';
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

  // SRS-15: the paginated, sortable library.
  router.get('/', validateQuery(listDocumentsQuerySchema), async (_req, res) => {
    const query = getValidQuery<ListDocumentsQuery>(res);
    const { documents, total } = await service.listDocuments(getWorkspaceScope(res), query);
    const body: ListDocumentsResponse = {
      documents: documents.map(toPublicDocument),
      page: query.page,
      pageSize: query.pageSize,
      total,
    };
    res.json(body);
  });

  router.get('/:id', async (req, res) => {
    const document = await service.getDocument(getWorkspaceScope(res), req.params.id);
    const body: DocumentResponse = { document: toPublicDocument(document) };
    res.json(body);
  });

  // C16: the viewer gets a short-lived presigned GET.
  router.get('/:id/file', async (req, res) => {
    const file = await service.getDownloadUrl(getWorkspaceScope(res), req.params.id);
    const body: DocumentFileResponse = { url: file.url, expiresAt: file.expiresAt.toISOString() };
    res.json(body);
  });

  // SRS-17 / plan D7: the client confirms first; deletion then runs as a job (202).
  router.delete('/:id', async (req, res) => {
    const { userId, role } = getAuthContext(res);
    const document = await service.requestDeletion(
      getWorkspaceScope(res),
      { userId, role },
      req.params.id,
    );
    const body: DocumentResponse = { document: toPublicDocument(document) };
    res.status(202).json(body);
  });

  // Plan D15 / C22: Retry.
  router.post('/:id/reprocess', async (req, res) => {
    const document = await service.reprocess(getWorkspaceScope(res), req.params.id);
    const body: DocumentResponse = { document: toPublicDocument(document) };
    res.status(202).json(body);
  });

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
