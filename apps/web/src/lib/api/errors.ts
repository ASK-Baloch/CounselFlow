import { errorResponseSchema, type ErrorCode, type ErrorDetail } from '@counselflow/shared';

/** A failed API call, carrying the gateway's error code, message and optional field details. */
export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: ErrorCode | 'NETWORK_ERROR',
    message: string,
    readonly details: ErrorDetail[] = [],
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

const TRY_AGAIN_LATER = 'Something went wrong. Please try again later.';

export async function toApiError(res: Response): Promise<ApiError> {
  try {
    const parsed = errorResponseSchema.safeParse(await res.json());
    if (parsed.success) {
      const { code, message, details } = parsed.data.error;
      return new ApiError(res.status, code, message, details ?? []);
    }
  } catch {
    // Not JSON (e.g. a proxy error page); fall through to a generic error.
  }
  return new ApiError(
    res.status,
    res.status >= 500 ? 'INTERNAL_ERROR' : 'VALIDATION_ERROR',
    TRY_AGAIN_LATER,
  );
}

export function networkError(): ApiError {
  return new ApiError(
    0,
    'NETWORK_ERROR',
    'Could not reach CounselFlow. Check your connection and try again.',
  );
}
