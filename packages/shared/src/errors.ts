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
  // 409: chat needs a document whose status is `ready` (UC-07 pre-condition 2).
  'DOCUMENT_NOT_READY',
  // 409: the user already has an answer streaming (Phase 3 plan D12).
  'CHAT_IN_PROGRESS',
  // A dependency (email, Groq, Pinecone, the AI service) is unavailable; try again later.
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
