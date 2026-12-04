import type { Logger } from 'pino';
import type { Env } from '../config/env.js';
import type { DocumentStorage } from '../storage/documentStorage.js';
import { R2DocumentStorage, createR2Client } from '../storage/r2Storage.js';
import { DocumentService } from './documentService.js';

export type DocumentServiceEnv = Pick<
  Env,
  | 'R2_ACCOUNT_ID'
  | 'R2_ACCESS_KEY_ID'
  | 'R2_SECRET_ACCESS_KEY'
  | 'R2_BUCKET'
  | 'UPLOAD_URL_TTL_SECONDS'
  | 'UPLOAD_EXPIRY_SECONDS'
  | 'MAX_PENDING_UPLOADS'
  | 'DOWNLOAD_URL_TTL_SECONDS'
>;

/** One construction path for the API process and the worker process. */
export function createDocumentService(
  config: DocumentServiceEnv,
  logger: Logger,
  now: () => Date,
  storage?: DocumentStorage,
): DocumentService {
  const documentStorage =
    storage ??
    new R2DocumentStorage(
      createR2Client({
        accountId: config.R2_ACCOUNT_ID,
        accessKeyId: config.R2_ACCESS_KEY_ID,
        secretAccessKey: config.R2_SECRET_ACCESS_KEY,
        bucket: config.R2_BUCKET,
      }),
      config.R2_BUCKET,
    );
  return new DocumentService(
    documentStorage,
    {
      uploadUrlTtlSeconds: config.UPLOAD_URL_TTL_SECONDS,
      uploadExpirySeconds: config.UPLOAD_EXPIRY_SECONDS,
      maxPendingUploads: config.MAX_PENDING_UPLOADS,
      downloadUrlTtlSeconds: config.DOWNLOAD_URL_TTL_SECONDS,
    },
    logger,
    now,
  );
}
