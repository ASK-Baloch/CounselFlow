import { loginRequestSchema, registerRequestSchema } from '@counselflow/shared';
import { Router, type Request } from 'express';
import { ipKeyGenerator, rateLimit } from 'express-rate-limit';
import { HttpError } from '../lib/httpError.js';
import { requireSameOrigin } from '../middleware/requireSameOrigin.js';
import { validateBody } from '../middleware/validateBody.js';
import type { AuthService } from './authService.js';
import { clearRefreshCookie, readRefreshCookie, setRefreshCookie } from './cookies.js';
import { getAuthContext, requireAuth } from './requireAuth.js';
import type { ClientInfo } from './sessions.js';
import type { AccessTokens } from './tokens.js';

export interface AuthRouterOptions {
  service: AuthService;
  tokens: AccessTokens;
  now: () => Date;
  webOrigin: string;
  secureCookies: boolean;
  rateLimitWindowMs: number;
  authRateLimitMax: number;
}

function clientInfo(req: Request): ClientInfo {
  return { ipAddress: req.ip ?? null, userAgent: req.get('user-agent') ?? null };
}

function emailFromBody(req: Request): string {
  const body: unknown = req.body;
  if (
    typeof body === 'object' &&
    body !== null &&
    'email' in body &&
    typeof body.email === 'string'
  ) {
    return body.email.trim().toLowerCase();
  }
  return '';
}

export function authRouter(options: AuthRouterOptions): Router {
  const { service, tokens, now, webOrigin, secureCookies } = options;
  const router = Router();

  // ADR-007 decision 12: a tighter limit per IP *and* email on credential endpoints, on top of
  // the global 100-per-15-minutes IP limit (SRS §3.4).
  const credentialLimit = rateLimit({
    windowMs: options.rateLimitWindowMs,
    limit: options.authRateLimitMax,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    keyGenerator: (req) => `${ipKeyGenerator(req.ip ?? '')}|${emailFromBody(req)}`,
    handler: (_req, _res, next) => {
      next(new HttpError(429, 'RATE_LIMITED', 'Too many attempts. Please try again later.'));
    },
  });

  router.post(
    '/register',
    credentialLimit,
    validateBody(registerRequestSchema),
    async (req, res) => {
      res.status(201).json(await service.register(registerRequestSchema.parse(req.body)));
    },
  );

  router.post('/login', credentialLimit, validateBody(loginRequestSchema), async (req, res) => {
    const { body, session } = await service.login(
      loginRequestSchema.parse(req.body),
      clientInfo(req),
    );
    setRefreshCookie(res, session.refreshToken, session.refreshExpiresAt, secureCookies);
    res.status(200).json(body);
  });

  router.post('/refresh', requireSameOrigin(webOrigin), async (req, res) => {
    try {
      const { body, session } = await service.refresh(readRefreshCookie(req), clientInfo(req));
      setRefreshCookie(res, session.refreshToken, session.refreshExpiresAt, secureCookies);
      res.status(200).json(body);
    } catch (err) {
      // A refresh that fails for any reason leaves the browser holding a useless cookie.
      clearRefreshCookie(res, secureCookies);
      throw err;
    }
  });

  router.post(
    '/logout',
    requireSameOrigin(webOrigin),
    requireAuth(tokens, now),
    async (_req, res) => {
      await service.logout(getAuthContext(res).familyId);
      clearRefreshCookie(res, secureCookies);
      res.status(204).end();
    },
  );

  return router;
}
