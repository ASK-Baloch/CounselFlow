import { createApp } from './app.js';
import { loadEnv } from './config/env.js';
import { connectDatabase, disconnectDatabase, getDatabaseStatus } from './db/connection.js';
import { createLogger } from './lib/logger.js';

const env = loadEnv();
const logger = createLogger(env.LOG_LEVEL);

try {
  await connectDatabase(env.MONGODB_URI, env.MONGODB_DB_NAME);
  logger.info({ db: env.MONGODB_DB_NAME }, 'Connected to MongoDB');
} catch (err) {
  // Only the driver's error is logged, never the connection string (it contains the password).
  logger.fatal({ err }, 'Could not connect to MongoDB; shutting down');
  process.exit(1);
}

const app = createApp({ config: env, logger, getDatabaseStatus });
const server = app.listen(env.PORT, () => {
  logger.info({ port: env.PORT }, 'Gateway listening');
});

function shutdown(signal: NodeJS.Signals): void {
  logger.info({ signal }, 'Shutting down');
  server.close(() => {
    void disconnectDatabase().finally(() => process.exit(0));
  });
}

process.once('SIGTERM', shutdown);
process.once('SIGINT', shutdown);
