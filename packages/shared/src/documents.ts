import { z } from 'zod';

// SRS-16 / deviation C14: the stored status vocabulary, shared by the gateway and the web app.
// `uploading` is the pre-state before SRS-16's first state (C15); `deleting` marks a document whose
// SRS-17 deletion is in progress (Phase 2 plan D7); `failed` carries a reason; `delete_failed` marks a
// deletion whose every attempt failed (with a reason): deleting it again queues a new attempt.
export const DOCUMENT_STATUSES = [
  'uploading',
  'uploaded',
  'extracting',
  'chunking',
  'embedding',
  'indexing',
  'ready',
  'failed',
  'deleting',
  'delete_failed',
] as const;

export type DocumentStatus = (typeof DOCUMENT_STATUSES)[number];

// Shown for `delete_failed` (owner decision 2026-12-05).
export const DELETE_FAILED_MESSAGE = 'Deletion failed. Delete the document again to retry.';

// SRS-13 / UC-05: genuine PDFs of at most 50 MB.
export const MAX_DOCUMENT_BYTES = 50 * 1024 * 1024;
export const PDF_CONTENT_TYPE = 'application/pdf';
export const PDF_MAGIC_BYTES = '%PDF-';

// UC-05 alternative flows: the exact user-facing messages.
export const INVALID_FILE_TYPE_MESSAGE = 'Invalid file type. Please upload a PDF document.';
export const FILE_TOO_LARGE_MESSAGE = 'File size exceeds the 50 MB limit.';
export const UPLOAD_INCOMPLETE_MESSAGE = 'The upload did not complete. Please try again.';

const FILENAME_MAX_LENGTH = 255;
// No control characters or path separators: the name is display-only (plan D12).
const isSafeFilename = (name: string): boolean =>
  ![...name].some((ch) => {
    const code = ch.charCodeAt(0);
    return code < 0x20 || code === 0x7f || ch === '/' || ch === '\\';
  });

// POST /api/v1/documents/uploads (UC-05 steps 2–4).
export const createUploadRequestSchema = z.object({
  filename: z
    .string()
    .trim()
    .min(1)
    .max(FILENAME_MAX_LENGTH)
    .refine(isSafeFilename, { message: 'must not contain control characters or slashes' })
    .refine((name) => name.toLowerCase().endsWith('.pdf'), { message: INVALID_FILE_TYPE_MESSAGE }),
  contentType: z.literal(PDF_CONTENT_TYPE, { error: INVALID_FILE_TYPE_MESSAGE }),
  sizeBytes: z.number().int().positive().max(MAX_DOCUMENT_BYTES, { error: FILE_TOO_LARGE_MESSAGE }),
});
export type CreateUploadRequest = z.infer<typeof createUploadRequestSchema>;

export const publicDocumentSchema = z.object({
  id: z.string(),
  title: z.string(),
  originalFilename: z.string(),
  sizeBytes: z.number(),
  pageCount: z.number().nullable(),
  chunkCount: z.number().nullable(),
  status: z.enum(DOCUMENT_STATUSES),
  failureReason: z.string().nullable(),
  uploadedAt: z.string(),
  updatedAt: z.string(),
});
export type PublicDocument = z.infer<typeof publicDocumentSchema>;

export const createUploadResponseSchema = z.object({
  document: publicDocumentSchema,
  upload: z.object({
    url: z.string(),
    // Send these headers with the PUT exactly as given: they are part of the signature.
    headers: z.record(z.string(), z.string()),
    expiresAt: z.string(),
  }),
});
export type CreateUploadResponse = z.infer<typeof createUploadResponseSchema>;

// POST /api/v1/documents/:id/complete → 202.
export const completeUploadResponseSchema = z.object({ document: publicDocumentSchema });
export type CompleteUploadResponse = z.infer<typeof completeUploadResponseSchema>;

// GET /api/v1/documents (SRS-15, plan D16): 20 per page, newest first by default.
export const DOCUMENT_SORT_FIELDS = ['name', 'uploadedAt', 'status', 'pageCount'] as const;
export const DEFAULT_DOCUMENT_PAGE_SIZE = 20;
export const MAX_DOCUMENT_PAGE_SIZE = 100;

export const listDocumentsQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce
    .number()
    .int()
    .min(1)
    .max(MAX_DOCUMENT_PAGE_SIZE)
    .default(DEFAULT_DOCUMENT_PAGE_SIZE),
  sort: z.enum(DOCUMENT_SORT_FIELDS).default('uploadedAt'),
  order: z.enum(['asc', 'desc']).default('desc'),
});
export type ListDocumentsQuery = z.infer<typeof listDocumentsQuerySchema>;

export const listDocumentsResponseSchema = z.object({
  documents: z.array(publicDocumentSchema),
  page: z.number(),
  pageSize: z.number(),
  total: z.number(),
});
export type ListDocumentsResponse = z.infer<typeof listDocumentsResponseSchema>;

export const documentResponseSchema = z.object({ document: publicDocumentSchema });
export type DocumentResponse = z.infer<typeof documentResponseSchema>;

// GET /api/v1/documents/:id/file: a short-lived presigned GET for the viewer (C16).
export const documentFileResponseSchema = z.object({ url: z.string(), expiresAt: z.string() });
export type DocumentFileResponse = z.infer<typeof documentFileResponseSchema>;
