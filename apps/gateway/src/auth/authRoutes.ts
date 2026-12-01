import {
  forgotPasswordRequestSchema,
  loginRequestSchema,
  registerRequestSchema,
  resetPasswordRequestSchema,
} from '@counselflow/shared';
import { Router, type Request, type RequestHandler } from 'express';
import { ipKeyGenerator, rateLimit } from 'express-rate-limit';
import { HttpError } from '../lib/httpError.js';
import { requireSameOrigin } from '../middleware/requireSameOrigin.js';
import { validateBody } from '../middleware/validateBody.js';
import type { AuthService } from './authService.js';
import { clearRefreshCookie, readRefreshCookie, setRefreshCookie } from './cookies.js';
import { getWorkspaceScope, workspaceScope } from '../workspaces/workspaceScope.js';
import type { PasswordResetService } from './passwordResetService.js';
import { getAuthContext } from './requireAuth.js';
import type { ClientInfo } from './sessions.js';

export interface AuthRouterOptions {
  service: AuthService;
  resetService: PasswordResetService;
  requireAuth: RequestHandler;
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
  const { service, resetService, requireAuth, webOrigin, secureCookies } = options;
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

  // UC-04 / C10: public; the same 202 reply whether or not the email is registered.
  router.post(
    '/forgot-password',
    credentialLimit,
    validateBody(forgotPasswordRequestSchema),
    async (req, res) => {
      res
        .status(202)
        .json(await resetService.requestReset(forgotPasswordRequestSchema.parse(req.body)));
    },
  );

  // UC-04 / C10: authenticated by the reset token in the body, not by a session. The body has
  // no email, so the credential limiter keys on the IP alone here, which also slows token guessing.
  router.post(
    '/reset-password',
    credentialLimit,
    validateBody(resetPasswordRequestSchema),
    async (req, res) => {
      await resetService.resetPassword(resetPasswordRequestSchema.parse(req.body));
      res.status(204).end();
    },
  );

  // UC-02 step 8: the signed-in user and their workspace, loaded through the workspace scope.
  router.get('/me', requireAuth, workspaceScope, async (_req, res) => {
    res.json(await service.me(getWorkspaceScope(res), getAuthContext(res)));
  });

  // SRS §3.7 / decision 22: accepting the "not legal advice" notice once per login.
  router.post('/disclaimer', requireAuth, async (_req, res) => {
    await service.acceptDisclaimer(getAuthContext(res).familyId);
    res.status(204).end();
  });

  // UC-03: authenticated by the refresh cookie alone (no access token needed) and idempotent:
  // the cookie is always cleared and 204 returned, even if it was missing or already revoked.
  router.post('/logout', requireSameOrigin(webOrigin), async (req, res) => {
    try {
      await service.logout(readRefreshCookie(req));
    } finally {
      clearRefreshCookie(res, secureCookies);
    }
    res.status(204).end();
  });

  return router;
}
