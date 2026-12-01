import { QueryClient } from '@tanstack/react-query';

// One client for the whole app, so logout can clear every cached query (UC-03).
export const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      // Auth errors are handled by the API client (refresh once, then end the session).
      retry: false,
      refetchOnWindowFocus: false,
    },
  },
});
