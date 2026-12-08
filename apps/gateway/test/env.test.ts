import { describe, expect, it } from 'vitest';
import { loadEnv } from '../src/config/env.js';

const required = {
  MONGODB_URI: 'mongodb+srv://user:pass@cluster.example.net/counselflow_db',
  MONGODB_DB_NAME: 'counselflow_db',
  WEB_ORIGIN: 'http://localhost:3000',
  JWT_ACCESS_SECRET: 'x'.repeat(48),
  // Fake test-only values; never real credentials.
  R2_ACCOUNT_ID: 'test-account',
  R2_ACCESS_KEY_ID: 'test-access-key-id',
  R2_SECRET_ACCESS_KEY: 'test-secret', // gitleaks:allow
  R2_BUCKET: 'counselflow-test-documents',
  AI_SERVICE_URL: 'http://localhost:8000',
  AI_SERVICE_API_KEY: 'k'.repeat(43),
};

describe('loadEnv', () => {
  it('applies defaults: SRS rate limit, ADR-007 token lifetimes, C4 lockout, bcrypt cost 12', () => {
    expect(loadEnv(required)).toEqual({
      ...required,
      NODE_ENV: 'development',
      PORT: 5000,
      LOG_LEVEL: 'info',
      TRUST_PROXY_HOPS: 0,
      RATE_LIMIT_WINDOW_MS: 900_000,
      RATE_LIMIT_MAX: 100,
      RATE_LIMIT_AUTHENTICATED_MAX: 600,
      ACCESS_TOKEN_TTL_SECONDS: 900,
      REFRESH_TOKEN_TTL_SECONDS: 604_800,
      SESSION_ABSOLUTE_TTL_SECONDS: 2_592_000,
      AUTH_RATE_LIMIT_MAX: 10,
      LOGIN_MAX_FAILED_ATTEMPTS: 3,
      LOGIN_LOCKOUT_SECONDS: 900,
      BCRYPT_COST: 12,
      PASSWORD_RESET_TTL_SECONDS: 1800,
      MAIL_TRANSPORT: 'file',
      DEV_MAIL_DIR: '.dev-mail',
      // ADR-008 / plan D8.
      UPLOAD_URL_TTL_SECONDS: 600,
      UPLOAD_EXPIRY_SECONDS: 3600,
      MAX_PENDING_UPLOADS: 5,
      DOWNLOAD_URL_TTL_SECONDS: 300,
      JOB_LEASE_SECONDS: 300,
      JOB_HEARTBEAT_SECONDS: 60,
      JOB_POLL_INTERVAL_MS: 2000,
      JOB_BACKOFF_BASE_SECONDS: 30,
      JOB_BACKOFF_MAX_SECONDS: 600,
      JOB_SUCCEEDED_RETENTION_DAYS: 7,
      JOB_DEAD_RETENTION_DAYS: 30,
      AI_INGEST_TIMEOUT_SECONDS: 900,
      AI_REQUEST_TIMEOUT_SECONDS: 30,
      CHAT_HISTORY_PAIRS: 4,
      CHAT_HEARTBEAT_SECONDS: 15,
      CHAT_STREAM_MAX_SECONDS: 60,
      CHAT_RATE_LIMIT_PER_MINUTE: 10,
    });
  });

  it('rejects an invalid R2 bucket name', () => {
    expect(() => loadEnv({ ...required, R2_BUCKET: 'Bad_Bucket' })).toThrow(/R2_BUCKET/);
  });

  it('rejects an AI service key shorter than 32 bytes', () => {
    expect(() => loadEnv({ ...required, AI_SERVICE_API_KEY: 'short' })).toThrow(
      /AI_SERVICE_API_KEY/,
    );
  });

  it('rejects an AI service URL that is not http(s)', () => {
    expect(() => loadEnv({ ...required, AI_SERVICE_URL: 'ftp://ai' })).toThrow(/AI_SERVICE_URL/);
  });

  it('refuses the development file mailer in production', () => {
    expect(() => loadEnv({ ...required, NODE_ENV: 'production' })).toThrow(/MAIL_TRANSPORT/);
  });

  it('allows a disabled mail transport in production (3j test deployment)', () => {
    const env = loadEnv({ ...required, NODE_ENV: 'production', MAIL_TRANSPORT: 'disabled' });
    expect(env.MAIL_TRANSPORT).toBe('disabled');
  });

  it('rejects an unknown mail transport', () => {
    expect(() => loadEnv({ ...required, MAIL_TRANSPORT: 'smtp' })).toThrow(/MAIL_TRANSPORT/);
  });

  it('rejects a JWT secret shorter than 32 bytes', () => {
    expect(() => loadEnv({ ...required, JWT_ACCESS_SECRET: 'too-short' })).toThrow(
      /JWT_ACCESS_SECRET/,
    );
  });

  it('rejects a bcrypt cost below the SRS minimum of 12', () => {
    expect(() => loadEnv({ ...required, BCRYPT_COST: '10' })).toThrow(/BCRYPT_COST/);
  });

  it.each(Object.keys(required))('fails fast and names %s when it is missing', (key) => {
    const env: Record<string, string> = { ...required };
    delete env[key];
    expect(() => loadEnv(env)).toThrow(new RegExp(`Invalid gateway environment[\\s\\S]*${key}`));
  });

  it('rejects a connection string that is not a MongoDB URI', () => {
    expect(() => loadEnv({ ...required, MONGODB_URI: 'postgres://x' })).toThrow(/MONGODB_URI/);
  });

  it('rejects a WEB_ORIGIN that is not an http(s) URL', () => {
    expect(() => loadEnv({ ...required, WEB_ORIGIN: 'ftp://localhost' })).toThrow(/WEB_ORIGIN/);
  });

  it('rejects an invalid port', () => {
    expect(() => loadEnv({ ...required, PORT: 'abc' })).toThrow(/PORT/);
  });

  it('does not include the connection string in the error message', () => {
    const secretUri = 'mongodb+srv://user:supersecret@cluster.example.net/db';
    let message = '';
    try {
      loadEnv({ ...required, MONGODB_URI: secretUri, PORT: 'abc' });
    } catch (err) {
      message = err instanceof Error ? err.message : String(err);
    }
    expect(message).toMatch(/PORT/);
    expect(message).not.toContain('supersecret');
  });
});
