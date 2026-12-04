import express, { type Express } from 'express';
import type { Logger } from 'pino';
import type { GatewayHealthResponse } from '@counselflow/shared';
import { authRouter } from './auth/authRoutes.js';
import { AuthService } from './auth/authService.js';
import { PasswordResetService } from './auth/passwordResetService.js';
import { requireAuth } from './auth/requireAuth.js';
import { userRouter } from './users/userRoutes.js';
import { UserService } from './users/userService.js';
import { workspaceRouter } from './workspaces/workspaceRoutes.js';
import { documentRouter } from './documents/documentRoutes.js';
import { DocumentService } from './documents/documentService.js';
import type { DocumentStorage } from './storage/documentStorage.js';
import { R2DocumentStorage, createR2Client } from './storage/r2Storage.js';
import { AccessTokens } from './auth/tokens.js';
import type { Env } from './config/env.js';
import type { DatabaseStatus } from './db/connection.js';
import { FileMailer } from './mail/fileMailer.js';
import type { Mailer } from './mail/mailer.js';
import { createErrorHandler, notFoundHandler } from './middleware/errorHandler.js';
import { requestLogger } from './middleware/requestLogger.js';
import { sanitizeBody } from './middleware/sanitizeBody.js';
import { apiRateLimit, corsPolicy, securityHeaders } from './middleware/security.js';

export type AppConfig = Pick<
  Env,
  | 'NODE_ENV'
  | 'WEB_ORIGIN'
  | 'TRUST_PROXY_HOPS'
  | 'RATE_LIMIT_WINDOW_MS'
  | 'RATE_LIMIT_MAX'
  | 'JWT_ACCESS_SECRET'
  | 'ACCESS_TOKEN_TTL_SECONDS'
  | 'REFRESH_TOKEN_TTL_SECONDS'
  | 'SESSION_ABSOLUTE_TTL_SECONDS'
  | 'AUTH_RATE_LIMIT_MAX'
  | 'LOGIN_MAX_FAILED_ATTEMPTS'
  | 'LOGIN_LOCKOUT_SECONDS'
  | 'BCRYPT_COST'
  | 'PASSWORD_RESET_TTL_SECONDS'
  | 'MAIL_TRANSPORT'
  | 'DEV_MAIL_DIR'
  | 'R2_ACCOUNT_ID'
  | 'R2_ACCESS_KEY_ID'
  | 'R2_SECRET_ACCESS_KEY'
  | 'R2_BUCKET'
  | 'UPLOAD_URL_TTL_SECONDS'
  | 'UPLOAD_EXPIRY_SECONDS'
  | 'MAX_PENDING_UPLOADS'
  | 'DOWNLOAD_URL_TTL_SECONDS'
>;

export interface AppDependencies {
  config: AppConfig;
  logger: Logger;
  getDatabaseStatus: () => DatabaseStatus;
  /** Injectable clock so tests can move time (token expiry, lockout) without waiting. */
  now?: () => Date;
  /** Injectable mailer for tests; defaults to the transport named by MAIL_TRANSPORT. */
  mailer?: Mailer;
  /** Injectable document storage for tests; defaults to R2 (ADR-008). */
  storage?: DocumentStorage;
}

const SECONDS_PER_MINUTE = 60;

export function createApp({
  config,
  logger,
  getDatabaseStatus,
  now = () => new Date(),
  mailer,
  storage,
}: AppDependencies): Express {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', config.TRUST_PROXY_HOPS);

  app.use(securityHeaders());
  app.use(corsPolicy(config.WEB_ORIGIN));
  app.use(requestLogger(logger));
  app.use(apiRateLimit(config.RATE_LIMIT_WINDOW_MS, config.RATE_LIMIT_MAX));
  app.use(express.json());
  app.use(sanitizeBody);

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

  const tokens = new AccessTokens(config.JWT_ACCESS_SECRET, config.ACCESS_TOKEN_TTL_SECONDS, now);
  const authService = new AuthService(
    {
      bcryptCost: config.BCRYPT_COST,
      refreshTokenTtlSeconds: config.REFRESH_TOKEN_TTL_SECONDS,
      sessionAbsoluteTtlSeconds: config.SESSION_ABSOLUTE_TTL_SECONDS,
      lockout: {
        maxFailedAttempts: config.LOGIN_MAX_FAILED_ATTEMPTS,
        lockoutMs: config.LOGIN_LOCKOUT_SECONDS * 1000,
      },
    },
    tokens,
    now,
  );
  const resetService = new PasswordResetService(
    {
      bcryptCost: config.BCRYPT_COST,
      ttlSeconds: config.PASSWORD_RESET_TTL_SECONDS,
      resetPageUrl: `${config.WEB_ORIGIN}/reset-password`,
    },
    mailer ??
      new FileMailer(
        config.DEV_MAIL_DIR,
        Math.round(config.PASSWORD_RESET_TTL_SECONDS / SECONDS_PER_MINUTE),
        now,
      ),
    logger,
    now,
  );
  const authenticated = requireAuth(tokens, now);
  app.use(
    '/api/v1/auth',
    authRouter({
      service: authService,
      resetService,
      requireAuth: authenticated,
      webOrigin: config.WEB_ORIGIN,
      secureCookies: config.NODE_ENV === 'production',
      rateLimitWindowMs: config.RATE_LIMIT_WINDOW_MS,
      authRateLimitMax: config.AUTH_RATE_LIMIT_MAX,
    }),
  );
  app.use('/api/v1/workspaces', workspaceRouter(authenticated));
  app.use('/api/v1/users', userRouter(new UserService(now), authenticated));
  const documentStorage =
    storage ??
    new R2DocumentStorage(
      createR2Client({
        accountId: config.R2_ACCOUNT_ID,
        accessKeyId: config.R2_ACCESS_KEY_ID,
        secretAccessKey: config.R2_SECRET_ACCESS_KEY,
        bucket: config.R2_BUCKET,
      }),
      config.R2_BUCKET,
    );
  const documentService = new DocumentService(
    documentStorage,
    {
      uploadUrlTtlSeconds: config.UPLOAD_URL_TTL_SECONDS,
      uploadExpirySeconds: config.UPLOAD_EXPIRY_SECONDS,
      maxPendingUploads: config.MAX_PENDING_UPLOADS,
      downloadUrlTtlSeconds: config.DOWNLOAD_URL_TTL_SECONDS,
    },
    logger,
    now,
  );
  app.use('/api/v1/documents', documentRouter(documentService, authenticated));

  app.use(notFoundHandler);
  app.use(createErrorHandler(logger));
  return app;
}
