import type { Express } from 'express';
import { createApp, type AppConfig } from '../src/app.js';
import type { DatabaseStatus } from '../src/db/connection.js';
import { createLogger } from '../src/lib/logger.js';

export const TEST_WEB_ORIGIN = 'http://localhost:3000';

export const testConfig: AppConfig = {
  WEB_ORIGIN: TEST_WEB_ORIGIN,
  TRUST_PROXY_HOPS: 0,
  RATE_LIMIT_WINDOW_MS: 15 * 60 * 1000,
  RATE_LIMIT_MAX: 100,
};

export function buildTestApp(
  overrides: Partial<AppConfig> = {},
  getDatabaseStatus: () => DatabaseStatus = () => 'up',
): Express {
  return createApp({
    config: { ...testConfig, ...overrides },
    logger: createLogger('silent'),
    getDatabaseStatus,
  });
}
