import { z } from 'zod';
import { mailTransportSchema } from '@counselflow/shared';

// SRS §3.4: the API gateway limits each IP to 100 requests per 15-minute window.
const SRS_RATE_LIMIT_WINDOW_MS = 15 * 60 * 1000;
const SRS_RATE_LIMIT_MAX = 100;
// Deviation C29 (owner decision 2026-12-08): signed-in users, per user per window.
const AUTHENTICATED_RATE_LIMIT_MAX = 600;

// ADR-007 decisions 2, 3 and 12, and resolution C4.
const ACCESS_TOKEN_TTL_SECONDS = 15 * 60;
const REFRESH_TOKEN_TTL_SECONDS = 7 * 24 * 60 * 60;
const SESSION_ABSOLUTE_TTL_SECONDS = 30 * 24 * 60 * 60;
const AUTH_RATE_LIMIT_MAX = 10;
const LOGIN_MAX_FAILED_ATTEMPTS = 3;
const LOGIN_LOCKOUT_SECONDS = 15 * 60;

// SRS-08 / UC-04: the reset link expires in 30 minutes.
const PASSWORD_RESET_TTL_SECONDS = 30 * 60;
// ADR-007 decision 13: in development, emails are written here (gitignored), never logged.
const DEFAULT_DEV_MAIL_DIR = '.dev-mail';

// SRS §3.4: bcrypt with a minimum cost factor of 12.
const MIN_BCRYPT_COST = 12;
// HS256 keys must carry at least 256 bits of entropy (RFC 7518 §3.2).
const MIN_JWT_SECRET_BYTES = 32;
// The gateway → AI service key (Phase 2 D11) is generated as 32 random bytes.
const MIN_SERVICE_KEY_BYTES = 32;
// S3/R2 bucket naming: 3–63 lowercase letters, digits and hyphens.
const BUCKET_NAME_PATTERN = /^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$/;

// ADR-008 / plan D8: 10-minute upload URL, sweep after 1 hour, at most 5 pending per user.
const UPLOAD_URL_TTL_SECONDS = 10 * 60;
const UPLOAD_EXPIRY_SECONDS = 60 * 60;
const MAX_PENDING_UPLOADS = 5;
const DOWNLOAD_URL_TTL_SECONDS = 5 * 60;
// ADR-009: 5-minute lease renewed every minute, poll every 2 s when idle, 30 s × 2ⁿ backoff
// capped at 10 minutes.
const JOB_LEASE_SECONDS = 5 * 60;
const JOB_HEARTBEAT_SECONDS = 60;
const JOB_POLL_INTERVAL_MS = 2000;
const JOB_BACKOFF_BASE_SECONDS = 30;
const JOB_BACKOFF_MAX_SECONDS = 10 * 60;
// ADR-009 retention: finished jobs are kept for inspection, then removed by a TTL index.
const JOB_SUCCEEDED_RETENTION_DAYS = 7;
const JOB_DEAD_RETENTION_DAYS = 30;

// Plan D9: an ingest request streams for the whole pipeline; other AI calls are short.
const AI_INGEST_TIMEOUT_SECONDS = 15 * 60;
const AI_REQUEST_TIMEOUT_SECONDS = 30;

// Phase 3 chat (ADR-010; plan D10, D12). SRS-32: the last 4 question-answer pairs.
const CHAT_HISTORY_PAIRS = 4;
const CHAT_HEARTBEAT_SECONDS = 15;
const CHAT_STREAM_MAX_SECONDS = 60;
const CHAT_RATE_LIMIT_PER_MINUTE = 10;

const atLeastBytes = (min: number) => (s: string) => Buffer.byteLength(s, 'utf8') >= min;

const envSchema = z
  .object({
    NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
    PORT: z.coerce.number().int().min(1).max(65535).default(5000),
    LOG_LEVEL: z
      .enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent'])
      .default('info'),
    MONGODB_URI: z
      .string()
      .regex(
        /^mongodb(\+srv)?:\/\/\S+$/,
        'must be a mongodb:// or mongodb+srv:// connection string',
      ),
    MONGODB_DB_NAME: z.string().min(1),
    WEB_ORIGIN: z.url({ protocol: /^https?$/ }),
    // Number of reverse proxies in front of the gateway (Render, the Next.js proxy), so that
    // rate limiting keys on the real client IP instead of the proxy's.
    TRUST_PROXY_HOPS: z.coerce.number().int().min(0).default(0),
    RATE_LIMIT_WINDOW_MS: z.coerce.number().int().positive().default(SRS_RATE_LIMIT_WINDOW_MS),
    RATE_LIMIT_MAX: z.coerce.number().int().positive().default(SRS_RATE_LIMIT_MAX),
    // Deviation C29: requests with a valid access token are counted per user, in the same window.
    RATE_LIMIT_AUTHENTICATED_MAX: z.coerce
      .number()
      .int()
      .positive()
      .default(AUTHENTICATED_RATE_LIMIT_MAX),

    JWT_ACCESS_SECRET: z
      .string()
      .refine((s) => Buffer.byteLength(s, 'utf8') >= MIN_JWT_SECRET_BYTES, {
        message: `must be at least ${MIN_JWT_SECRET_BYTES} bytes`,
      }),
    ACCESS_TOKEN_TTL_SECONDS: z.coerce.number().int().positive().default(ACCESS_TOKEN_TTL_SECONDS),
    REFRESH_TOKEN_TTL_SECONDS: z.coerce
      .number()
      .int()
      .positive()
      .default(REFRESH_TOKEN_TTL_SECONDS),
    SESSION_ABSOLUTE_TTL_SECONDS: z.coerce
      .number()
      .int()
      .positive()
      .default(SESSION_ABSOLUTE_TTL_SECONDS),
    AUTH_RATE_LIMIT_MAX: z.coerce.number().int().positive().default(AUTH_RATE_LIMIT_MAX),
    LOGIN_MAX_FAILED_ATTEMPTS: z.coerce
      .number()
      .int()
      .positive()
      .default(LOGIN_MAX_FAILED_ATTEMPTS),
    LOGIN_LOCKOUT_SECONDS: z.coerce.number().int().positive().default(LOGIN_LOCKOUT_SECONDS),
    BCRYPT_COST: z.coerce.number().int().min(MIN_BCRYPT_COST).max(31).default(MIN_BCRYPT_COST),

    PASSWORD_RESET_TTL_SECONDS: z.coerce
      .number()
      .int()
      .positive()
      .default(PASSWORD_RESET_TTL_SECONDS),
    // `file` is the development outbox, refused in production below. `disabled` sends nothing
    // (Phase 3 test deployment: Render free blocks SMTP; a real mail API is chosen in Phase 7).
    MAIL_TRANSPORT: mailTransportSchema.default('file'),
    DEV_MAIL_DIR: z.string().min(1).default(DEFAULT_DEV_MAIL_DIR),

    // ADR-008: Cloudflare R2 (S3 API). Required: the gateway is the only component with
    // storage credentials.
    R2_ACCOUNT_ID: z.string().min(1),
    R2_ACCESS_KEY_ID: z.string().min(1),
    R2_SECRET_ACCESS_KEY: z.string().min(1),
    R2_BUCKET: z.string().regex(BUCKET_NAME_PATTERN, 'must be a valid bucket name'),
    // ADR-008 / plan D8: upload URL lifetime, sweep age for unconfirmed uploads, pending cap.
    UPLOAD_URL_TTL_SECONDS: z.coerce.number().int().positive().default(UPLOAD_URL_TTL_SECONDS),
    UPLOAD_EXPIRY_SECONDS: z.coerce.number().int().positive().default(UPLOAD_EXPIRY_SECONDS),
    MAX_PENDING_UPLOADS: z.coerce.number().int().positive().default(MAX_PENDING_UPLOADS),
    // C16: viewer / AI-service download URLs live for 5 minutes.
    DOWNLOAD_URL_TTL_SECONDS: z.coerce.number().int().positive().default(DOWNLOAD_URL_TTL_SECONDS),
    // ADR-009 job queue and worker.
    JOB_LEASE_SECONDS: z.coerce.number().int().positive().default(JOB_LEASE_SECONDS),
    JOB_HEARTBEAT_SECONDS: z.coerce.number().int().positive().default(JOB_HEARTBEAT_SECONDS),
    JOB_POLL_INTERVAL_MS: z.coerce.number().int().positive().default(JOB_POLL_INTERVAL_MS),
    JOB_BACKOFF_BASE_SECONDS: z.coerce.number().int().positive().default(JOB_BACKOFF_BASE_SECONDS),
    JOB_BACKOFF_MAX_SECONDS: z.coerce.number().int().positive().default(JOB_BACKOFF_MAX_SECONDS),
    JOB_SUCCEEDED_RETENTION_DAYS: z.coerce
      .number()
      .int()
      .positive()
      .default(JOB_SUCCEEDED_RETENTION_DAYS),
    JOB_DEAD_RETENTION_DAYS: z.coerce.number().int().positive().default(JOB_DEAD_RETENTION_DAYS),

    // ADR-009 / Phase 2 D11: the worker calls the AI service with this shared key.
    AI_SERVICE_URL: z.url({ protocol: /^https?$/ }),
    AI_SERVICE_API_KEY: z.string().refine(atLeastBytes(MIN_SERVICE_KEY_BYTES), {
      message: `must be at least ${MIN_SERVICE_KEY_BYTES} bytes`,
    }),
    AI_INGEST_TIMEOUT_SECONDS: z.coerce
      .number()
      .int()
      .positive()
      .default(AI_INGEST_TIMEOUT_SECONDS),
    AI_REQUEST_TIMEOUT_SECONDS: z.coerce
      .number()
      .int()
      .positive()
      .default(AI_REQUEST_TIMEOUT_SECONDS),

    // Phase 3 grounded chat (ADR-010; plan D10, D12).
    CHAT_HISTORY_PAIRS: z.coerce.number().int().min(0).default(CHAT_HISTORY_PAIRS),
    CHAT_HEARTBEAT_SECONDS: z.coerce.number().int().positive().default(CHAT_HEARTBEAT_SECONDS),
    CHAT_STREAM_MAX_SECONDS: z.coerce.number().int().positive().default(CHAT_STREAM_MAX_SECONDS),
    CHAT_RATE_LIMIT_PER_MINUTE: z.coerce
      .number()
      .int()
      .positive()
      .default(CHAT_RATE_LIMIT_PER_MINUTE),
  })
  .superRefine((env, ctx) => {
    if (env.NODE_ENV === 'production' && env.MAIL_TRANSPORT === 'file') {
      ctx.addIssue({
        code: 'custom',
        path: ['MAIL_TRANSPORT'],
        message: 'the file mailer is for development only; configure a real mail transport',
      });
    }
  });

export type Env = z.infer<typeof envSchema>;

export function loadEnv(source: NodeJS.ProcessEnv = process.env): Env {
  const result = envSchema.safeParse(source);
  if (!result.success) {
    // Fail fast at boot: a misconfigured gateway must never start serving traffic.
    throw new Error(`Invalid gateway environment:\n${z.prettifyError(result.error)}`);
  }
  return result.data;
}
