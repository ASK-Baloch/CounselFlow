import { z } from 'zod';

// ADR-007 decision 14: the fixed error-code catalogue.
export const ERROR_CODES = [
  'VALIDATION_ERROR',
  'INVALID_CREDENTIALS',
  'ACCOUNT_BLOCKED',
  'WORKSPACE_INACTIVE',
  'EMAIL_TAKEN',
  // 409: the change would leave the workspace without an active administrator (SRS-07).
  'LAST_ADMIN_REQUIRED',
  'UNAUTHORIZED',
  'TOKEN_INVALID',
  'FORBIDDEN',
  'NOT_FOUND',
  'RATE_LIMITED',
  'PAYLOAD_TOO_LARGE',
  // 413: a document over the 50 MB limit (UC-05), whether declared before upload or found after.
  'FILE_TOO_LARGE',
  // A dependency (email, and from Phase 6 Groq or Pinecone) is unavailable; try again later.
  'SERVICE_UNAVAILABLE',
  'INTERNAL_ERROR',
] as const;

export type ErrorCode = (typeof ERROR_CODES)[number];

export const errorDetailSchema = z.object({
  field: z.string(),
  rule: z.string(),
  message: z.string(),
});

export type ErrorDetail = z.infer<typeof errorDetailSchema>;

export const errorResponseSchema = z.object({
  error: z.object({
    code: z.enum(ERROR_CODES),
    message: z.string(),
    details: z.array(errorDetailSchema).optional(),
  }),
});

export type ErrorResponse = z.infer<typeof errorResponseSchema>;
