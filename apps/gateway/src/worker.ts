/**
 * npm run worker — the job worker process (ADR-009). Its own entrypoint, separate from the API,
 * so it can move to a separate host later without code changes (plan D10).
 */
import { loadEnv } from './config/env.js';
import { connectDatabase, disconnectDatabase } from './db/connection.js';
import {
  createDocumentService,
  createDocumentStorage,
  createIngestionService,
} from './documents/createDocumentService.js';
import { createJobHandlers } from './jobs/handlers.js';
import { MongoJobQueue } from './jobs/jobQueue.js';
import { JobWorker } from './jobs/jobWorker.js';
import { createLogger } from './lib/logger.js';
import { ensureIndexes } from './models/index.js';

const env = loadEnv();
const logger = createLogger(env.LOG_LEVEL).child({ process: 'worker' });
const now = () => new Date();
const DAY_SECONDS = 24 * 60 * 60;

async function main(): Promise<void> {
  await connectDatabase(env.MONGODB_URI, env.MONGODB_DB_NAME);
  await ensureIndexes();
  const queue = new MongoJobQueue(
    {
      leaseSeconds: env.JOB_LEASE_SECONDS,
      backoffBaseSeconds: env.JOB_BACKOFF_BASE_SECONDS,
      backoffMaxSeconds: env.JOB_BACKOFF_MAX_SECONDS,
      succeededRetentionSeconds: env.JOB_SUCCEEDED_RETENTION_DAYS * DAY_SECONDS,
      deadRetentionSeconds: env.JOB_DEAD_RETENTION_DAYS * DAY_SECONDS,
    },
    now,
  );
  const storage = createDocumentStorage(env);
  const worker = new JobWorker(
    queue,
    createJobHandlers(
      createDocumentService(env, logger, now, storage),
      createIngestionService(env, storage, logger),
    ),
    {
      pollIntervalMs: env.JOB_POLL_INTERVAL_MS,
      heartbeatIntervalMs: env.JOB_HEARTBEAT_SECONDS * 1000,
    },
    logger,
  );
  worker.start();

  const shutdown = (signal: NodeJS.Signals): void => {
    logger.info({ signal }, 'Worker stopping after the current job');
    void worker
      .stop()
      .then(() => disconnectDatabase())
      .finally(() => process.exit(0));
  };
  process.once('SIGINT', shutdown);
  process.once('SIGTERM', shutdown);
}

main().catch((err: unknown) => {
  logger.fatal({ err: err instanceof Error ? err.message : String(err) }, 'Worker failed to start');
  process.exit(1);
});
