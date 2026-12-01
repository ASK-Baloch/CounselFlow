import { parseCookie } from 'cookie';
import type { CookieOptions, Request, Response } from 'express';

// ADR-007 decision 5.
export const REFRESH_COOKIE_NAME = 'cf_refresh';
export const REFRESH_COOKIE_PATH = '/api/v1/auth';

// ADR-007 decision 23: a non-secret "a login exists" marker on Path=/ so the web app's
// middleware can redirect page routes to /login. It grants nothing; the API still checks the
// access token on every request. Always set and cleared together with the refresh cookie.
export const PRESENCE_COOKIE_NAME = 'cf_auth';
const PRESENCE_COOKIE_PATH = '/';
const PRESENCE_COOKIE_VALUE = '1';

export function readRefreshCookie(req: Request): string | undefined {
  const header = req.headers.cookie;
  if (!header) return undefined;
  return parseCookie(header)[REFRESH_COOKIE_NAME];
}

function baseOptions(secure: boolean): CookieOptions {
  return { httpOnly: true, secure, sameSite: 'lax' };
}

/** Sets the refresh cookie and the presence cookie with the same expiry. */
export function setRefreshCookie(
  res: Response,
  token: string,
  expiresAt: Date,
  secure: boolean,
): void {
  res.cookie(REFRESH_COOKIE_NAME, token, {
    ...baseOptions(secure),
    path: REFRESH_COOKIE_PATH,
    expires: expiresAt,
  });
  res.cookie(PRESENCE_COOKIE_NAME, PRESENCE_COOKIE_VALUE, {
    ...baseOptions(secure),
    path: PRESENCE_COOKIE_PATH,
    expires: expiresAt,
  });
}

/** Clears the refresh cookie and the presence cookie together. */
export function clearRefreshCookie(res: Response, secure: boolean): void {
  res.clearCookie(REFRESH_COOKIE_NAME, { ...baseOptions(secure), path: REFRESH_COOKIE_PATH });
  res.clearCookie(PRESENCE_COOKIE_NAME, { ...baseOptions(secure), path: PRESENCE_COOKIE_PATH });
}
