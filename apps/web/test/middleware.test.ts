// @vitest-environment node
import { NextRequest } from 'next/server';
import { describe, expect, it } from 'vitest';
import { config, middleware } from '@/middleware';

function requestTo(path: string, cookie?: string): NextRequest {
  return new NextRequest(new URL(path, 'http://localhost:3000'), {
    headers: cookie ? { cookie } : {},
  });
}

describe('middleware route protection (ADR-007 decision 23)', () => {
  it('redirects a protected page to /login when the presence cookie is absent', () => {
    const res = middleware(requestTo('/dashboard'));
    expect(res.status).toBe(307);
    const location = new URL(res.headers.get('location') ?? '');
    expect(location.pathname).toBe('/login');
    expect(location.searchParams.get('next')).toBe('/dashboard');
  });

  it('keeps the original path and query in `next`', () => {
    const res = middleware(requestTo('/documents/abc?tab=risk'));
    const location = new URL(res.headers.get('location') ?? '');
    expect(location.searchParams.get('next')).toBe('/documents/abc?tab=risk');
  });

  it('lets the request through when the presence cookie exists', () => {
    const res = middleware(requestTo('/dashboard', 'cf_auth=1'));
    expect(res.status).toBe(200);
    expect(res.headers.get('location')).toBeNull();
    expect(res.headers.get('x-middleware-next')).toBe('1');
  });

  it('ignores the refresh cookie alone (it is never sent to page routes anyway)', () => {
    const res = middleware(requestTo('/dashboard', 'cf_refresh=abc'));
    expect(res.status).toBe(307);
  });

  it('protects every app area including the disclaimer page, but not login or the API', () => {
    expect(config.matcher).toEqual(
      expect.arrayContaining(['/dashboard/:path*', '/disclaimer', '/documents/:path*']),
    );
    expect(config.matcher.some((m) => m.startsWith('/login') || m.startsWith('/api'))).toBe(false);
  });
});
