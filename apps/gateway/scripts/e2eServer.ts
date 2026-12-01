/**
 * Test-only: the real gateway on a throwaway in-memory MongoDB replica set, for the Playwright
 * end-to-end tests. Never connects to Atlas and never reads apps/gateway/.env.
 */
import { randomBytes } from 'node:crypto';
import { MongoMemoryReplSet } from 'mongodb-memory-server';
import { createApp } from '../src/app.js';
import { loadEnv } from '../src/config/env.js';
import { connectDatabase, disconnectDatabase, getDatabaseStatus } from '../src/db/connection.js';
import { createLogger } from '../src/lib/logger.js';
import { ensureIndexes } from '../src/models/index.js';

const E2E_GATEWAY_PORT = 5050;
const E2E_WEB_ORIGIN = 'http://localhost:3100';

const replSet = await MongoMemoryReplSet.create({ replSet: { count: 1 } });
const env = loadEnv({
  NODE_ENV: 'test',
  PORT: String(E2E_GATEWAY_PORT),
  LOG_LEVEL: 'warn',
  MONGODB_URI: replSet.getUri(),
  MONGODB_DB_NAME: 'counselflow_e2e',
  WEB_ORIGIN: E2E_WEB_ORIGIN,
  // One proxy hop: the Next.js server in front of the gateway.
  TRUST_PROXY_HOPS: '1',
  // A fresh random key per run; it exists only in this process's memory.
  JWT_ACCESS_SECRET: randomBytes(48).toString('base64url'),
  DEV_MAIL_DIR: '.dev-mail-e2e',
  // Placeholders: the E2E gateway uses fake storage and a fake AI service, never R2 or Pinecone.
  R2_ACCOUNT_ID: 'e2e-not-used',
  R2_ACCESS_KEY_ID: 'e2e-not-used',
  R2_SECRET_ACCESS_KEY: 'e2e-not-used', // gitleaks:allow
  R2_BUCKET: 'e2e-not-used',
  AI_SERVICE_URL: 'http://localhost:8090',
  AI_SERVICE_API_KEY: randomBytes(32).toString('base64url'),
});

await connectDatabase(env.MONGODB_URI, env.MONGODB_DB_NAME);
await ensureIndexes();
const logger = createLogger(env.LOG_LEVEL);
const server = createApp({ config: env, logger, getDatabaseStatus }).listen(env.PORT, () => {
  logger.warn({ port: env.PORT }, 'E2E gateway listening (in-memory database)');
});

async function shutdown(): Promise<void> {
  server.close();
  await disconnectDatabase();
  await replSet.stop();
  process.exit(0);
}
process.once('SIGTERM', () => void shutdown());
process.once('SIGINT', () => void shutdown());
