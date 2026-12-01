'use client';
import { useQuery } from '@tanstack/react-query';
import { fetchMe } from './authApi';

export const SESSION_QUERY_KEY = ['auth', 'me'] as const;

/**
 * The signed-in user, their workspace and the per-login disclaimer flag (GET /auth/me).
 * On a fresh page load the access token is not in memory yet; the API client's 401 → refresh →
 * retry restores it from the refresh cookie.
 */
export function useSession() {
  return useQuery({ queryKey: SESSION_QUERY_KEY, queryFn: fetchMe, staleTime: 60_000 });
}
