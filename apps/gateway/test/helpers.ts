import type { Express } from 'express';
import type { AiClient } from '../src/ai/aiClient.js';
import { createApp, type AppConfig } from '../src/app.js';
import type { DatabaseStatus } from '../src/db/connection.js';
import { createLogger } from '../src/lib/logger.js';
import type { Mailer, PasswordResetEmail } from '../src/mail/mailer.js';
import type { DocumentStorage } from '../src/storage/documentStorage.js';
import { MemoryDocumentStorage } from '../src/storage/memoryStorage.js';

export const TEST_WEB_ORIGIN = 'http://localhost:3000';
// Test-only signing key (deliberately low-entropy and obviously fake; never used outside tests).
export const TEST_JWT_SECRET = 'x'.repeat(48);

export const testConfig: AppConfig = {
  NODE_ENV: 'test',
  WEB_ORIGIN: TEST_WEB_ORIGIN,
  TRUST_PROXY_HOPS: 0,
  RATE_LIMIT_WINDOW_MS: 15 * 60 * 1000,
  RATE_LIMIT_MAX: 1000,
  RATE_LIMIT_AUTHENTICATED_MAX: 1000,
  JWT_ACCESS_SECRET: TEST_JWT_SECRET,
  ACCESS_TOKEN_TTL_SECONDS: 15 * 60,
  REFRESH_TOKEN_TTL_SECONDS: 7 * 24 * 60 * 60,
  SESSION_ABSOLUTE_TTL_SECONDS: 30 * 24 * 60 * 60,
  AUTH_RATE_LIMIT_MAX: 1000,
  LOGIN_MAX_FAILED_ATTEMPTS: 3,
  LOGIN_LOCKOUT_SECONDS: 15 * 60,
  BCRYPT_COST: 12,
  PASSWORD_RESET_TTL_SECONDS: 30 * 60,
  MAIL_TRANSPORT: 'file',
  DEV_MAIL_DIR: '.dev-mail-test-unused',
  // Fake R2 settings: tests inject MemoryDocumentStorage, so these never reach the network.
  R2_ACCOUNT_ID: '0123456789abcdef0123456789abcdef',
  R2_ACCESS_KEY_ID: 'test-access-key',
  R2_SECRET_ACCESS_KEY: 'test-secret-key', // gitleaks:allow
  R2_BUCKET: 'counselflow-test',
  UPLOAD_URL_TTL_SECONDS: 600,
  UPLOAD_EXPIRY_SECONDS: 3600,
  MAX_PENDING_UPLOADS: 5,
  DOWNLOAD_URL_TTL_SECONDS: 300,
  // Tests inject a fake AI client, so this URL is never called.
  AI_SERVICE_URL: 'http://ai.test',
  AI_SERVICE_API_KEY: 'test-service-key-0123456789abcdef0123', // gitleaks:allow
  AI_INGEST_TIMEOUT_SECONDS: 900,
  AI_REQUEST_TIMEOUT_SECONDS: 30,
  CHAT_HISTORY_PAIRS: 4,
  CHAT_HEARTBEAT_SECONDS: 15,
  CHAT_STREAM_MAX_SECONDS: 60,
  CHAT_RATE_LIMIT_PER_MINUTE: 1000,
};

/** Captures outgoing email in memory; optionally fails, to test UC-04 alternative 4. */
export class InMemoryMailer implements Mailer {
  readonly sent: PasswordResetEmail[] = [];
  fail = false;

  async sendPasswordReset(email: PasswordResetEmail): Promise<void> {
    if (this.fail) throw new Error('simulated mail outage');
    this.sent.push(email);
  }

  /** The raw token from the most recent reset link (it travels in the URL fragment). */
  lastToken(): string {
    const url = this.sent.at(-1)?.resetUrl ?? '';
    const token = new URL(url).hash.replace(/^#token=/, '');
    if (!token) throw new Error('no reset email captured');
    return token;
  }
}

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
  mailer: Mailer = new InMemoryMailer(),
  storage: DocumentStorage = new MemoryDocumentStorage(),
  ai?: AiClient,
): Express {
  return createApp({
    config: { ...testConfig, ...overrides },
    logger: createLogger('silent'),
    getDatabaseStatus,
    now,
    mailer,
    storage,
    ai,
  });
}
