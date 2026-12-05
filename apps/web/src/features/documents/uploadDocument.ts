import {
  FILE_TOO_LARGE_MESSAGE,
  INVALID_FILE_TYPE_MESSAGE,
  MAX_DOCUMENT_BYTES,
  PDF_CONTENT_TYPE,
  UPLOAD_INCOMPLETE_MESSAGE,
  type PublicDocument,
} from '@counselflow/shared';
import { ApiError } from '@/lib/api/client';
import { completeUpload, createUpload } from './documentsApi';

/**
 * R2 answers 403 SignatureDoesNotMatch when the bytes sent differ from what was signed (type or
 * size, ADR-008) — e.g. the file changed on disk after it was chosen. Shown instead of a generic
 * failure (Phase 2 plan, slice 2i).
 */
export const UPLOAD_REJECTED_MESSAGE =
  'The storage service rejected this file because it changed after you chose it. Please choose the file again.';

/** A failed upload with the message to show (UC-05 alternative flows). */
export class UploadError extends Error {
  override name = 'UploadError';
}

/** UC-05 step 1: the browser's own check; the gateway checks the stored file again (C23). */
export function validateFile(file: File): string | null {
  const isPdf =
    file.name.toLowerCase().endsWith('.pdf') &&
    (file.type === PDF_CONTENT_TYPE || file.type === '');
  if (!isPdf || file.size === 0) return INVALID_FILE_TYPE_MESSAGE;
  if (file.size > MAX_DOCUMENT_BYTES) return FILE_TOO_LARGE_MESSAGE;
  return null;
}

/** Fraction of bytes sent, 0..1. */
export type ProgressListener = (fraction: number) => void;

function putToStorage(
  url: string,
  headers: Record<string, string>,
  file: File,
  onProgress: ProgressListener,
): Promise<void> {
  // XMLHttpRequest, not fetch: only XHR reports upload progress in browsers.
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('PUT', url);
    for (const [name, value] of Object.entries(headers)) xhr.setRequestHeader(name, value);
    xhr.upload.onprogress = (event) => {
      if (event.lengthComputable) onProgress(event.loaded / event.total);
    };
    xhr.onload = () => {
      if (xhr.status >= 200 && xhr.status < 300) {
        onProgress(1);
        resolve();
      } else if (xhr.status === 403 && xhr.responseText.includes('SignatureDoesNotMatch')) {
        reject(new UploadError(UPLOAD_REJECTED_MESSAGE));
      } else {
        reject(new UploadError(UPLOAD_INCOMPLETE_MESSAGE));
      }
    };
    xhr.onerror = () => reject(new UploadError(UPLOAD_INCOMPLETE_MESSAGE));
    xhr.send(file);
  });
}

function messageOf(err: unknown): string {
  if (err instanceof UploadError || err instanceof ApiError) return err.message;
  return UPLOAD_INCOMPLETE_MESSAGE;
}

/**
 * UC-05: register the upload, send the file straight to storage (ADR-008), then ask the gateway
 * to validate it and queue processing. Throws UploadError with the message to show.
 */
export async function uploadDocument(
  file: File,
  onProgress: ProgressListener,
): Promise<PublicDocument> {
  const invalid = validateFile(file);
  if (invalid) throw new UploadError(invalid);
  try {
    const { document, upload } = await createUpload(file);
    await putToStorage(upload.url, upload.headers, file, onProgress);
    return await completeUpload(document.id);
  } catch (err) {
    throw new UploadError(messageOf(err));
  }
}
