import express, { type Express } from 'express';
import type { Logger } from 'pino';
import type { GatewayHealthResponse } from '@counselflow/shared';
import type { Env } from './config/env.js';
import type { DatabaseStatus } from './db/connection.js';
import { createErrorHandler, notFoundHandler } from './middleware/errorHandler.js';
import { requestLogger } from './middleware/requestLogger.js';
import { apiRateLimit, corsPolicy, securityHeaders } from './middleware/security.js';

export type AppConfig = Pick<
  Env,
  'WEB_ORIGIN' | 'TRUST_PROXY_HOPS' | 'RATE_LIMIT_WINDOW_MS' | 'RATE_LIMIT_MAX'
>;

export interface AppDependencies {
  config: AppConfig;
  logger: Logger;
  getDatabaseStatus: () => DatabaseStatus;
}

export function createApp({ config, logger, getDatabaseStatus }: AppDependencies): Express {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', config.TRUST_PROXY_HOPS);

  app.use(securityHeaders());
  app.use(corsPolicy(config.WEB_ORIGIN));
  app.use(requestLogger(logger));
  app.use(apiRateLimit(config.RATE_LIMIT_WINDOW_MS, config.RATE_LIMIT_MAX));
  app.use(express.json());

  app.get('/health', (_req, res) => {
    const db = getDatabaseStatus();
    const body: GatewayHealthResponse = {
      status: db === 'up' ? 'ok' : 'degraded',
      service: 'gateway',
      db,
    };
    // 503 lets the host's health check take a gateway without a database out of rotation.
    res.status(db === 'up' ? 200 : 503).json(body);
  });

  app.use(notFoundHandler);
  app.use(createErrorHandler(logger));
  return app;
}
