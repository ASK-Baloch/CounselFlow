import type { ErrorResponse } from '@counselflow/shared';

// Reached only when GATEWAY_URL is not configured (see next.config.ts), e.g. a Vercel preview
// before the gateway is deployed. Every API call gets the standard 503 so the UI can show
// "The service is unavailable. Please try again later." instead of a broken page.
export const dynamic = 'force-dynamic';

function unavailable(): Response {
  const body: ErrorResponse = {
    error: {
      code: 'SERVICE_UNAVAILABLE',
      message: 'The service is unavailable. Please try again later.',
    },
  };
  return Response.json(body, { status: 503 });
}

export const GET = unavailable;
export const POST = unavailable;
export const PUT = unavailable;
export const PATCH = unavailable;
export const DELETE = unavailable;
