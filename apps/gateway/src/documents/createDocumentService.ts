import type { Logger } from 'pino';
import { HttpAiClient, type AiClient } from '../ai/aiClient.js';
import type { Env } from '../config/env.js';
import type { DocumentStorage } from '../storage/documentStorage.js';
import { R2DocumentStorage, createR2Client } from '../storage/r2Storage.js';
import { DocumentService } from './documentService.js';
import { IngestionService } from './ingestionService.js';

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

export type IngestionEnv = Pick<
  Env,
  | 'AI_SERVICE_URL'
  | 'AI_SERVICE_API_KEY'
  | 'AI_INGEST_TIMEOUT_SECONDS'
  | 'AI_REQUEST_TIMEOUT_SECONDS'
  | 'DOWNLOAD_URL_TTL_SECONDS'
>;

export function createDocumentStorage(config: DocumentServiceEnv): DocumentStorage {
  return new R2DocumentStorage(
    createR2Client({
      accountId: config.R2_ACCOUNT_ID,
      accessKeyId: config.R2_ACCESS_KEY_ID,
      secretAccessKey: config.R2_SECRET_ACCESS_KEY,
      bucket: config.R2_BUCKET,
    }),
    config.R2_BUCKET,
  );
}

/** One construction path for the API process and the worker process. */
export function createDocumentService(
  config: DocumentServiceEnv,
  logger: Logger,
  now: () => Date,
  storage?: DocumentStorage,
): DocumentService {
  return new DocumentService(
    storage ?? createDocumentStorage(config),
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

export type AiClientEnv = Pick<
  Env,
  | 'AI_SERVICE_URL'
  | 'AI_SERVICE_API_KEY'
  | 'AI_INGEST_TIMEOUT_SECONDS'
  | 'AI_REQUEST_TIMEOUT_SECONDS'
>;

/** The AI service client used by the worker (ingestion) and the API (chat). */
export function createAiClient(config: AiClientEnv): AiClient {
  return new HttpAiClient({
    baseUrl: config.AI_SERVICE_URL,
    apiKey: config.AI_SERVICE_API_KEY,
    ingestTimeoutMs: config.AI_INGEST_TIMEOUT_SECONDS * 1000,
    requestTimeoutMs: config.AI_REQUEST_TIMEOUT_SECONDS * 1000,
  });
}

/** The worker's ingestion and deletion steps (plan D1, D7). */
export function createIngestionService(
  config: IngestionEnv,
  storage: DocumentStorage,
  logger: Logger,
  ai?: AiClient,
): IngestionService {
  return new IngestionService(
    storage,
    ai ?? createAiClient(config),
    { fileUrlTtlSeconds: config.DOWNLOAD_URL_TTL_SECONDS },
    logger,
  );
}
