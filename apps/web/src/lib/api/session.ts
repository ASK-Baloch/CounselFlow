import { accessTokenResponseSchema } from '@counselflow/shared';
import { networkError, toApiError } from './errors';

// ADR-007 decision 4: the access token lives in memory only (never localStorage), so a script
// injected into the page cannot read a stored copy. A reload recovers it via the refresh cookie.
let accessToken: string | null = null;
let inFlightRefresh: Promise<boolean> | null = null;

// One name for every tab: navigator.locks serialises refresh across the whole browser profile.
export const REFRESH_LOCK_NAME = 'counselflow-refresh';
const REFRESH_URL = '/api/v1/auth/refresh';

export function getAccessToken(): string | null {
  return accessToken;
}

export function setAccessToken(token: string | null): void {
  accessToken = token;
}

/** Returns true with a fresh access token, false if the login has ended (401/403). */
async function callRefresh(): Promise<boolean> {
  let res: Response;
  try {
    res = await fetch(REFRESH_URL, { method: 'POST', credentials: 'same-origin' });
  } catch {
    throw networkError();
  }
  if (res.status === 401 || res.status === 403) {
    accessToken = null;
    return false;
  }
  if (!res.ok) throw await toApiError(res);
  accessToken = accessTokenResponseSchema.parse(await res.json()).accessToken;
  return true;
}

/**
 * ADR-007 / roadmap Phase 1f: refreshes the access token.
 * - Within a tab, concurrent callers share one request.
 * - Across tabs, navigator.locks lets only one tab refresh at a time; the others wait and then
 *   present the already-rotated cookie, so the server never sees the same token twice (which its
 *   strict reuse detection would treat as theft).
 */
export function refreshSession(): Promise<boolean> {
  if (!inFlightRefresh) {
    const locks = typeof navigator === 'undefined' ? undefined : navigator.locks;
    const run = async (): Promise<boolean> =>
      locks ? await locks.request(REFRESH_LOCK_NAME, callRefresh) : callRefresh();
    inFlightRefresh = run().finally(() => {
      inFlightRefresh = null;
    });
  }
  return inFlightRefresh;
}
