// SRS-16 / deviation C14: the stored status vocabulary, shared by the gateway and the web app.
// `uploading` is the pre-state before SRS-16's first state (C15); `deleting` marks a document whose
// SRS-17 deletion is in progress (Phase 2 plan D7); `failed` carries a reason.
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
] as const;

export type DocumentStatus = (typeof DOCUMENT_STATUSES)[number];

// SRS-13 / UC-05: genuine PDFs of at most 50 MB.
export const MAX_DOCUMENT_BYTES = 50 * 1024 * 1024;
export const PDF_CONTENT_TYPE = 'application/pdf';
export const PDF_MAGIC_BYTES = '%PDF-';
