import { z } from 'zod';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError, apiRequest, onSessionEnded } from '@/lib/api/client';
import { REFRESH_LOCK_NAME, getAccessToken, setAccessToken } from '@/lib/api/session';

const okSchema = z.object({ ok: z.boolean() });

function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

const unauthorized = () => json(401, { error: { code: 'TOKEN_INVALID', message: 'expired' } });
const refreshed = (token: string) =>
  json(200, { accessToken: token, tokenType: 'Bearer', expiresIn: 900 });

let fetchMock: ReturnType<typeof vi.fn>;

beforeEach(() => {
  setAccessToken('old-token');
  fetchMock = vi.fn();
  vi.stubGlobal('fetch', fetchMock);
});

afterEach(() => {
  vi.unstubAllGlobals();
  setAccessToken(null);
});

function calledUrls(): string[] {
  return fetchMock.mock.calls.map((call) => String(call[0]));
}

function authHeaderOf(callIndex: number): string | undefined {
  const init = fetchMock.mock.calls[callIndex]?.[1] as RequestInit | undefined;
  return (init?.headers as Record<string, string> | undefined)?.Authorization;
}

describe('apiRequest', () => {
  it('sends the in-memory access token to the same-origin /api proxy', async () => {
    fetchMock.mockResolvedValueOnce(json(200, { ok: true }));
    await expect(apiRequest('/auth/me', { schema: okSchema })).resolves.toEqual({ ok: true });
    expect(calledUrls()).toEqual(['/api/v1/auth/me']);
    expect(authHeaderOf(0)).toBe('Bearer old-token');
  });

  it('on 401 refreshes once and retries once with the new token', async () => {
    fetchMock
      .mockResolvedValueOnce(unauthorized())
      .mockResolvedValueOnce(refreshed('new-token'))
      .mockResolvedValueOnce(json(200, { ok: true }));

    await expect(apiRequest('/auth/me', { schema: okSchema })).resolves.toEqual({ ok: true });
    expect(calledUrls()).toEqual(['/api/v1/auth/me', '/api/v1/auth/refresh', '/api/v1/auth/me']);
    expect(authHeaderOf(2)).toBe('Bearer new-token');
    expect(getAccessToken()).toBe('new-token');
  });

  it('ends the session when the refresh is refused, without looping', async () => {
    const ended = vi.fn();
    const stop = onSessionEnded(ended);
    fetchMock
      .mockResolvedValueOnce(unauthorized())
      .mockResolvedValueOnce(json(401, { error: { code: 'TOKEN_INVALID', message: 'no' } }));

    await expect(apiRequest('/auth/me', { schema: okSchema })).rejects.toBeInstanceOf(ApiError);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(ended).toHaveBeenCalledTimes(1);
    expect(getAccessToken()).toBeNull();
    stop();
  });

  it('ends the session if the retry is still unauthorized (refreshes only once)', async () => {
    const ended = vi.fn();
    const stop = onSessionEnded(ended);
    fetchMock
      .mockResolvedValueOnce(unauthorized())
      .mockResolvedValueOnce(refreshed('new-token'))
      .mockResolvedValueOnce(unauthorized());

    await expect(apiRequest('/auth/me')).rejects.toMatchObject({ status: 401 });
    expect(fetchMock).toHaveBeenCalledTimes(3);
    expect(ended).toHaveBeenCalledTimes(1);
    stop();
  });

  it('shares one refresh between concurrent requests in the same tab', async () => {
    fetchMock.mockImplementation((url: string) => {
      if (url.endsWith('/auth/refresh')) return Promise.resolve(refreshed('new-token'));
      return Promise.resolve(
        authHeaderOf(fetchMock.mock.calls.length - 1) === 'Bearer new-token'
          ? json(200, { ok: true })
          : unauthorized(),
      );
    });
    await Promise.all([
      apiRequest('/a', { schema: okSchema }),
      apiRequest('/b', { schema: okSchema }),
    ]);
    expect(calledUrls().filter((u) => u.endsWith('/auth/refresh'))).toHaveLength(1);
  });

  it('on a page load restores the session once before any call, so nothing gets a 401', async () => {
    setAccessToken(null);
    fetchMock.mockImplementation((url: string, init?: RequestInit) => {
      if (url.endsWith('/auth/refresh')) return Promise.resolve(refreshed('restored-token'));
      const auth = (init?.headers as Record<string, string> | undefined)?.Authorization;
      return Promise.resolve(
        auth === 'Bearer restored-token' ? json(200, { ok: true }) : unauthorized(),
      );
    });

    await Promise.all([
      apiRequest('/auth/me', { schema: okSchema }),
      apiRequest('/documents', { schema: okSchema }),
    ]);

    // The refresh goes first; both calls then carry the restored token on their only attempt.
    expect(calledUrls()).toEqual(['/api/v1/auth/refresh', '/api/v1/auth/me', '/api/v1/documents']);
    expect(authHeaderOf(1)).toBe('Bearer restored-token');
    expect(authHeaderOf(2)).toBe('Bearer restored-token');
  });

  it('on a page load without a valid refresh cookie ends the session without calling the API', async () => {
    setAccessToken(null);
    const ended = vi.fn();
    const stop = onSessionEnded(ended);
    fetchMock.mockResolvedValueOnce(json(401, { error: { code: 'TOKEN_INVALID', message: 'no' } }));

    await expect(apiRequest('/auth/me', { schema: okSchema })).rejects.toMatchObject({
      status: 401,
      code: 'UNAUTHORIZED',
    });
    expect(calledUrls()).toEqual(['/api/v1/auth/refresh']);
    expect(ended).toHaveBeenCalledTimes(1);
    stop();
  });

  it('refreshes under the cross-tab Web Lock when available', async () => {
    const request = vi.fn((_name: string, callback: () => Promise<boolean>) => callback());
    vi.stubGlobal('navigator', { locks: { request } });
    fetchMock
      .mockResolvedValueOnce(unauthorized())
      .mockResolvedValueOnce(refreshed('new-token'))
      .mockResolvedValueOnce(json(200, { ok: true }));

    await apiRequest('/auth/me', { schema: okSchema });
    expect(request).toHaveBeenCalledWith(REFRESH_LOCK_NAME, expect.any(Function));
  });

  it('does not attach a token or refresh for unauthenticated calls', async () => {
    fetchMock.mockResolvedValueOnce(
      json(401, { error: { code: 'INVALID_CREDENTIALS', message: 'Invalid email or password.' } }),
    );
    await expect(
      apiRequest('/auth/login', {
        method: 'POST',
        body: { email: 'a', password: 'b' },
        auth: false,
      }),
    ).rejects.toMatchObject({ code: 'INVALID_CREDENTIALS', message: 'Invalid email or password.' });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(authHeaderOf(0)).toBeUndefined();
  });

  it('turns the gateway error body into an ApiError with details', async () => {
    fetchMock.mockResolvedValueOnce(
      json(400, {
        error: {
          code: 'VALIDATION_ERROR',
          message: 'Some fields are invalid.',
          details: [
            { field: 'email', rule: 'invalid_format', message: 'Enter a valid email address.' },
          ],
        },
      }),
    );
    const err = await apiRequest('/auth/register', { method: 'POST', body: {}, auth: false }).catch(
      (e: unknown) => e,
    );
    expect(err).toMatchObject({ status: 400, code: 'VALIDATION_ERROR' });
    expect((err as ApiError).details[0]?.field).toBe('email');
  });

  it('reports a network failure as NETWORK_ERROR', async () => {
    fetchMock.mockRejectedValueOnce(new TypeError('Failed to fetch'));
    await expect(apiRequest('/auth/me', { auth: false })).rejects.toMatchObject({
      code: 'NETWORK_ERROR',
    });
  });
});
