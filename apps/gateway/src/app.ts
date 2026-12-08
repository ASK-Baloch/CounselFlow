import express, { type Express } from 'express';
import type { Logger } from 'pino';
import type { GatewayHealthResponse } from '@counselflow/shared';
import { authRouter } from './auth/authRoutes.js';
import { AuthService } from './auth/authService.js';
import { PasswordResetService } from './auth/passwordResetService.js';
import { bearerUserId, requireAuth } from './auth/requireAuth.js';
import { userRouter } from './users/userRoutes.js';
import { UserService } from './users/userService.js';
import { workspaceRouter } from './workspaces/workspaceRoutes.js';
import { documentRouter } from './documents/documentRoutes.js';
import { createAiClient, createDocumentService } from './documents/createDocumentService.js';
import type { AiClient } from './ai/aiClient.js';
import { conversationRouter, documentConversationsRouter } from './chat/chatRoutes.js';
import { ChatService } from './chat/chatService.js';
import type { DocumentStorage } from './storage/documentStorage.js';
import { AccessTokens } from './auth/tokens.js';
import type { Env } from './config/env.js';
import type { DatabaseStatus } from './db/connection.js';
import { FileMailer } from './mail/fileMailer.js';
import type { Mailer } from './mail/mailer.js';
import { createErrorHandler, notFoundHandler } from './middleware/errorHandler.js';
import { requestLogger } from './middleware/requestLogger.js';
import { sanitizeBody } from './middleware/sanitizeBody.js';
import { corsPolicy, securityHeaders, tieredRateLimit } from './middleware/security.js';

export type AppConfig = Pick<
  Env,
  | 'NODE_ENV'
  | 'WEB_ORIGIN'
  | 'TRUST_PROXY_HOPS'
  | 'RATE_LIMIT_WINDOW_MS'
  | 'RATE_LIMIT_MAX'
  | 'RATE_LIMIT_AUTHENTICATED_MAX'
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
  | 'AI_SERVICE_URL'
  | 'AI_SERVICE_API_KEY'
  | 'AI_INGEST_TIMEOUT_SECONDS'
  | 'AI_REQUEST_TIMEOUT_SECONDS'
  | 'CHAT_HISTORY_PAIRS'
  | 'CHAT_HEARTBEAT_SECONDS'
  | 'CHAT_STREAM_MAX_SECONDS'
  | 'CHAT_RATE_LIMIT_PER_MINUTE'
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
  /** Injectable AI service client for tests; defaults to HTTP (ADR-010). */
  ai?: AiClient;
}

const SECONDS_PER_MINUTE = 60;

export function createApp({
  config,
  logger,
  getDatabaseStatus,
  now = () => new Date(),
  mailer,
  storage,
  ai,
}: AppDependencies): Express {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', config.TRUST_PROXY_HOPS);

  const tokens = new AccessTokens(config.JWT_ACCESS_SECRET, config.ACCESS_TOKEN_TTL_SECONDS, now);

  app.use(securityHeaders());
  app.use(corsPolicy(config.WEB_ORIGIN));
  app.use(requestLogger(logger));
  app.use(
    tieredRateLimit({
      windowMs: config.RATE_LIMIT_WINDOW_MS,
      perIpLimit: config.RATE_LIMIT_MAX,
      perUserLimit: config.RATE_LIMIT_AUTHENTICATED_MAX,
      identifyUser: (req) => bearerUserId(tokens, req.get('authorization')),
    }),
  );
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
  const documentService = createDocumentService(config, logger, now, storage);
  const chatService = new ChatService(
    documentService,
    ai ?? createAiClient(config),
    { historyPairs: config.CHAT_HISTORY_PAIRS },
    logger,
    now,
  );
  // Mounted before the document router, which would otherwise see these paths first.
  app.use(
    '/api/v1/documents/:documentId/conversations',
    documentConversationsRouter(chatService, authenticated),
  );
  app.use('/api/v1/documents', documentRouter(documentService, authenticated));
  app.use(
    '/api/v1/conversations',
    conversationRouter(
      chatService,
      authenticated,
      {
        heartbeatSeconds: config.CHAT_HEARTBEAT_SECONDS,
        streamMaxSeconds: config.CHAT_STREAM_MAX_SECONDS,
        questionsPerMinute: config.CHAT_RATE_LIMIT_PER_MINUTE,
      },
      logger,
    ),
  );

  app.use(notFoundHandler);
  app.use(createErrorHandler(logger));
  return app;
}
