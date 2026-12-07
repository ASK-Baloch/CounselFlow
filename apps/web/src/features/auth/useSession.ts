'use client';
import { useQuery } from '@tanstack/react-query';
import { fetchMe } from './authApi';

export const SESSION_QUERY_KEY = ['auth', 'me'] as const;

/**
 * The signed-in user, their workspace and the per-login disclaimer flag (GET /auth/me).
 * One shared query: every component that needs the session reads this cache entry, so a page
 * load fetches /auth/me once. On a fresh page load the API client first restores the access token
 * from the refresh cookie (one locked refresh), then sends this request with it.
 */
export function useSession() {
  return useQuery({ queryKey: SESSION_QUERY_KEY, queryFn: fetchMe, staleTime: 60_000 });
}
