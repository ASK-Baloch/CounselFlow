import type { Express } from 'express';
import { createApp, type AppConfig } from '../src/app.js';
import type { DatabaseStatus } from '../src/db/connection.js';
import { createLogger } from '../src/lib/logger.js';

export const TEST_WEB_ORIGIN = 'http://localhost:3000';
// Test-only signing key (deliberately low-entropy and obviously fake; never used outside tests).
export const TEST_JWT_SECRET = 'x'.repeat(48);

export const testConfig: AppConfig = {
  NODE_ENV: 'test',
  WEB_ORIGIN: TEST_WEB_ORIGIN,
  TRUST_PROXY_HOPS: 0,
  RATE_LIMIT_WINDOW_MS: 15 * 60 * 1000,
  RATE_LIMIT_MAX: 1000,
  JWT_ACCESS_SECRET: TEST_JWT_SECRET,
  ACCESS_TOKEN_TTL_SECONDS: 15 * 60,
  REFRESH_TOKEN_TTL_SECONDS: 7 * 24 * 60 * 60,
  SESSION_ABSOLUTE_TTL_SECONDS: 30 * 24 * 60 * 60,
  AUTH_RATE_LIMIT_MAX: 1000,
  LOGIN_MAX_FAILED_ATTEMPTS: 3,
  LOGIN_LOCKOUT_SECONDS: 15 * 60,
  BCRYPT_COST: 12,
};

/** A clock tests can move forward to simulate token expiry and lockout windows. */
export class TestClock {
  private current: number;

  constructor(start = Date.UTC(2026, 11, 1, 9, 0, 0)) {
    this.current = start;
  }

  readonly now = (): Date => new Date(this.current);

  advanceSeconds(seconds: number): void {
    this.current += seconds * 1000;
  }
}

export function buildTestApp(
  overrides: Partial<AppConfig> = {},
  getDatabaseStatus: () => DatabaseStatus = () => 'up',
  now?: () => Date,
): Express {
  return createApp({
    config: { ...testConfig, ...overrides },
    logger: createLogger('silent'),
    getDatabaseStatus,
    now,
  });
}
