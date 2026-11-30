import express, { type Express } from 'express';
import type { Logger } from 'pino';
import type { GatewayHealthResponse } from '@counselflow/shared';
import { authRouter } from './auth/authRoutes.js';
import { AuthService } from './auth/authService.js';
import { AccessTokens } from './auth/tokens.js';
import type { Env } from './config/env.js';
import type { DatabaseStatus } from './db/connection.js';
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
>;

export interface AppDependencies {
  config: AppConfig;
  logger: Logger;
  getDatabaseStatus: () => DatabaseStatus;
  /** Injectable clock so tests can move time (token expiry, lockout) without waiting. */
  now?: () => Date;
}

export function createApp({
  config,
  logger,
  getDatabaseStatus,
  now = () => new Date(),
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
  app.use(
    '/api/v1/auth',
    authRouter({
      service: authService,
      webOrigin: config.WEB_ORIGIN,
      secureCookies: config.NODE_ENV === 'production',
      rateLimitWindowMs: config.RATE_LIMIT_WINDOW_MS,
      authRateLimitMax: config.AUTH_RATE_LIMIT_MAX,
    }),
  );

  app.use(notFoundHandler);
  app.use(createErrorHandler(logger));
  return app;
}
