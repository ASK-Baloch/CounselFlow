import type { z } from 'zod';
import { ApiError, networkError, toApiError } from './errors';
import { getAccessToken, refreshSession } from './session';

const API_BASE = '/api/v1';

type SessionEndedListener = () => void;
const sessionEndedListeners = new Set<SessionEndedListener>();

/** Called when the login can no longer be refreshed; the app uses it to clear state and go to /login. */
export function onSessionEnded(listener: SessionEndedListener): () => void {
  sessionEndedListeners.add(listener);
  return () => sessionEndedListeners.delete(listener);
}

function notifySessionEnded(): void {
  for (const listener of sessionEndedListeners) listener();
}

export interface ApiRequestOptions<T> {
  method?: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE';
  body?: unknown;
  /** Send the access token and refresh on 401. Off for login, register and the like. */
  auth?: boolean;
  /** Validates the response body; omit for 204 responses. */
  schema?: z.ZodType<T>;
}

const SIGNED_OUT_MESSAGE = 'You are not signed in.';

/**
 * Same-origin JSON request to the gateway (proxied via /api, ADR-007 decision 1).
 * - With no access token in memory (a fresh page load), an authenticated call first restores the
 *   session from the refresh cookie. Every call made meanwhile waits for that same single, locked
 *   refresh instead of being sent without a token and failing with 401.
 * - On a 401 from an authenticated call (an expired token) it refreshes once and retries once; if
 *   that still fails the login is over and listeners are told. It never loops.
 */
export async function apiRequest<T = void>(
  path: string,
  { method = 'GET', body, auth = true, schema }: ApiRequestOptions<T> = {},
): Promise<T> {
  const res = await authorizedFetch(path, method, body, auth);
  if (!res.ok) throw await toApiError(res);
  if (res.status === 204 || !schema) return undefined as T;
  return schema.parse(await res.json());
}

/**
 * ADR-010: POSTs `body` and returns the open `text/event-stream` response, with the same session
 * handling as apiRequest. A JSON error before the stream opens is thrown as an ApiError.
 */
export async function apiStream(
  path: string,
  body: unknown,
  signal: AbortSignal,
): Promise<Response> {
  const res = await authorizedFetch(path, 'POST', body, true, signal);
  if (!res.ok) throw await toApiError(res);
  return res;
}

async function authorizedFetch(
  path: string,
  method: NonNullable<ApiRequestOptions<unknown>['method']>,
  body: unknown,
  auth: boolean,
  signal?: AbortSignal,
): Promise<Response> {
  const send = async (): Promise<Response> => {
    const token = auth ? getAccessToken() : null;
    try {
      return await fetch(`${API_BASE}${path}`, {
        method,
        credentials: 'same-origin',
        headers: {
          ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
        body: body === undefined ? undefined : JSON.stringify(body),
        signal,
      });
    } catch (err) {
      if (signal?.aborted) throw err;
      throw networkError();
    }
  };

  if (auth && getAccessToken() === null && !(await refreshSession())) {
    notifySessionEnded();
    throw new ApiError(401, 'UNAUTHORIZED', SIGNED_OUT_MESSAGE);
  }

  let res = await send();
  if (auth && res.status === 401) {
    if (!(await refreshSession())) {
      notifySessionEnded();
      throw await toApiError(res);
    }
    res = await send();
    if (res.status === 401) {
      notifySessionEnded();
      throw await toApiError(res);
    }
  }
  return res;
}

export { ApiError };
