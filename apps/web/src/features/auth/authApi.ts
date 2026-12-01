import {
  forgotPasswordResponseSchema,
  loginResponseSchema,
  meResponseSchema,
  registerResponseSchema,
  type ForgotPasswordRequest,
  type LoginRequest,
  type LoginResponse,
  type MeResponse,
  type RegisterRequest,
  type RegisterResponse,
  type ResetPasswordRequest,
} from '@counselflow/shared';
import { apiRequest } from '@/lib/api/client';
import { setAccessToken } from '@/lib/api/session';

// UC-01: creates the workspace and its admin; no tokens are issued (C3).
export function register(input: RegisterRequest): Promise<RegisterResponse> {
  return apiRequest('/auth/register', {
    method: 'POST',
    body: input,
    auth: false,
    schema: registerResponseSchema,
  });
}

// UC-02: the gateway sets the refresh and presence cookies; the access token stays in memory.
export async function login(input: LoginRequest): Promise<LoginResponse> {
  const body = await apiRequest('/auth/login', {
    method: 'POST',
    body: input,
    auth: false,
    schema: loginResponseSchema,
  });
  setAccessToken(body.accessToken);
  return body;
}

// UC-04 request form.
export function requestPasswordReset(input: ForgotPasswordRequest) {
  return apiRequest('/auth/forgot-password', {
    method: 'POST',
    body: input,
    auth: false,
    schema: forgotPasswordResponseSchema,
  });
}

// UC-04 new-password form; the token comes from the link's #fragment.
export function resetPassword(input: ResetPasswordRequest): Promise<void> {
  return apiRequest('/auth/reset-password', { method: 'POST', body: input, auth: false });
}

export function fetchMe(): Promise<MeResponse> {
  return apiRequest('/auth/me', { schema: meResponseSchema });
}

// SRS §3.7 / ADR-007 decision 22: recorded once per login on the server.
export function acceptDisclaimer(): Promise<void> {
  return apiRequest('/auth/disclaimer', { method: 'POST' });
}

// UC-03: authenticated by the refresh cookie alone; idempotent on the server.
export function logoutOnServer(): Promise<void> {
  return apiRequest('/auth/logout', { method: 'POST', auth: false });
}
