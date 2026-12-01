import { NextResponse, type NextRequest } from 'next/server';

// ADR-007 decision 23: a non-secret presence cookie set by the gateway alongside the refresh
// cookie. Its absence means "no login in this browser", so page routes redirect to /login.
// It grants nothing: every API call is still authorised by the gateway.
export const PRESENCE_COOKIE = 'cf_auth';

export function middleware(request: NextRequest) {
  if (request.cookies.has(PRESENCE_COOKIE)) return NextResponse.next();

  const login = request.nextUrl.clone();
  login.pathname = '/login';
  login.search = '';
  // The login page validates `next` with safeNextPath before using it (open-redirect guard).
  login.searchParams.set('next', `${request.nextUrl.pathname}${request.nextUrl.search}`);
  return NextResponse.redirect(login);
}

export const config = {
  matcher: [
    '/dashboard/:path*',
    '/disclaimer',
    '/documents/:path*',
    '/matters/:path*',
    '/clients/:path*',
    '/comparison/:path*',
    '/clauses/:path*',
    '/tasks/:path*',
    '/reports/:path*',
    '/settings/:path*',
  ],
};
