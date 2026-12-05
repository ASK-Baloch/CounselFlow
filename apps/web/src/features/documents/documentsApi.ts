import {
  completeUploadResponseSchema,
  createUploadResponseSchema,
  documentFileResponseSchema,
  documentResponseSchema,
  listDocumentsResponseSchema,
  type DocumentStatus,
  type ListDocumentsQuery,
  type ListDocumentsResponse,
  type PublicDocument,
} from '@counselflow/shared';
import { apiRequest } from '@/lib/api/client';

const BASE = '/documents';

export const documentKeys = {
  all: ['documents'] as const,
  list: (query: ListDocumentsQuery) => ['documents', 'list', query] as const,
  one: (id: string) => ['documents', 'one', id] as const,
};

/** Still changing on the server: the library keeps polling while any document is in one (C21). */
export const IN_PROGRESS_STATUSES: ReadonlySet<DocumentStatus> = new Set([
  'uploading',
  'uploaded',
  'extracting',
  'chunking',
  'embedding',
  'indexing',
  'deleting',
]);

export function listDocuments(query: ListDocumentsQuery): Promise<ListDocumentsResponse> {
  const params = new URLSearchParams({
    page: String(query.page),
    pageSize: String(query.pageSize),
    sort: query.sort,
    order: query.order,
  });
  return apiRequest(`${BASE}?${params.toString()}`, { schema: listDocumentsResponseSchema });
}

export async function getDocument(id: string): Promise<PublicDocument> {
  const res = await apiRequest(`${BASE}/${encodeURIComponent(id)}`, {
    schema: documentResponseSchema,
  });
  return res.document;
}

/** C16: a presigned GET that expires after a few minutes; fetch it just before opening the file. */
export async function getDocumentFileUrl(id: string): Promise<string> {
  const res = await apiRequest(`${BASE}/${encodeURIComponent(id)}/file`, {
    schema: documentFileResponseSchema,
  });
  return res.url;
}

export async function deleteDocument(id: string): Promise<PublicDocument> {
  const res = await apiRequest(`${BASE}/${encodeURIComponent(id)}`, {
    method: 'DELETE',
    schema: documentResponseSchema,
  });
  return res.document;
}

export async function reprocessDocument(id: string): Promise<PublicDocument> {
  const res = await apiRequest(`${BASE}/${encodeURIComponent(id)}/reprocess`, {
    method: 'POST',
    schema: documentResponseSchema,
  });
  return res.document;
}

export function createUpload(file: File) {
  return apiRequest(`${BASE}/uploads`, {
    method: 'POST',
    body: { filename: file.name, contentType: 'application/pdf', sizeBytes: file.size },
    schema: createUploadResponseSchema,
  });
}

export async function completeUpload(id: string): Promise<PublicDocument> {
  const res = await apiRequest(`${BASE}/${encodeURIComponent(id)}/complete`, {
    method: 'POST',
    schema: completeUploadResponseSchema,
  });
  return res.document;
}
