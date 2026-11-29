import express, { type Express } from 'express';
import type { Logger } from 'pino';
import type { HealthResponse } from '@counselflow/shared';
import { createErrorHandler, notFoundHandler } from './middleware/errorHandler.js';

export function createApp(logger: Logger): Express {
  const app = express();
  app.disable('x-powered-by');
  app.use(express.json());

  app.get('/health', (_req, res) => {
    const body: HealthResponse = { status: 'ok', service: 'gateway' };
    res.json(body);
  });

  app.use(notFoundHandler);
  app.use(createErrorHandler(logger));
  return app;
}
