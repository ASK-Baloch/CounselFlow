import { z } from 'zod';
import { PASSWORD_MAX_LENGTH } from './password.js';

// RFC 5321 caps a usable address at 254 characters.
const EMAIL_MAX_LENGTH = 254;
const FULL_NAME_MAX_LENGTH = 100;
const FIRM_NAME_MAX_LENGTH = 200;
// The detailed password rules (C11) are checked separately so each failed rule can be reported;
// this bound only stops absurdly large inputs before they reach bcrypt.
const PASSWORD_INPUT_MAX_LENGTH = PASSWORD_MAX_LENGTH * 4;

export const emailSchema = z
  .string()
  .trim()
  .toLowerCase()
  .max(EMAIL_MAX_LENGTH)
  .pipe(z.email({ message: 'Enter a valid email address.' }));

const passwordInputSchema = z.string().min(1, 'Enter a password.').max(PASSWORD_INPUT_MAX_LENGTH);

// UC-01 / SRS-03: Full Name, Email, Password, Organization Name.
export const registerRequestSchema = z.object({
  fullName: z.string().trim().min(1, 'Enter your full name.').max(FULL_NAME_MAX_LENGTH),
  email: emailSchema,
  password: passwordInputSchema,
  firmName: z.string().trim().min(1, 'Enter your organization name.').max(FIRM_NAME_MAX_LENGTH),
});

export type RegisterRequest = z.infer<typeof registerRequestSchema>;

// UC-02: Email Address and Password.
export const loginRequestSchema = z.object({
  email: emailSchema,
  password: passwordInputSchema,
});

export type LoginRequest = z.infer<typeof loginRequestSchema>;

export const USER_ROLES = ['admin', 'standard'] as const;
export const USER_STATUSES = ['active', 'blocked'] as const;

export const publicUserSchema = z.object({
  id: z.string(),
  workspaceId: z.string(),
  fullName: z.string(),
  email: z.string(),
  role: z.enum(USER_ROLES),
  status: z.enum(USER_STATUSES),
  lastLoginAt: z.string().nullable(),
  createdAt: z.string(),
});

export type PublicUser = z.infer<typeof publicUserSchema>;

export const publicWorkspaceSchema = z.object({
  id: z.string(),
  firmName: z.string(),
  subscriptionTier: z.string(),
});

export type PublicWorkspace = z.infer<typeof publicWorkspaceSchema>;

// Resolution C3: registration returns the new account but no tokens.
export const registerResponseSchema = z.object({
  user: publicUserSchema,
  workspace: publicWorkspaceSchema,
});

export type RegisterResponse = z.infer<typeof registerResponseSchema>;

export const accessTokenResponseSchema = z.object({
  accessToken: z.string(),
  tokenType: z.literal('Bearer'),
  expiresIn: z.number().int().positive(),
});

export type AccessTokenResponse = z.infer<typeof accessTokenResponseSchema>;

// UC-04: the request form takes only the registered email.
export const forgotPasswordRequestSchema = z.object({ email: emailSchema });

export type ForgotPasswordRequest = z.infer<typeof forgotPasswordRequestSchema>;

// UC-04 alternative 1: the same reply whether or not the email is registered.
export const FORGOT_PASSWORD_MESSAGE = 'If this email is registered, a reset link will be sent.';

export const forgotPasswordResponseSchema = z.object({ message: z.string() });

export type ForgotPasswordResponse = z.infer<typeof forgotPasswordResponseSchema>;

// Reset tokens are 32 random bytes in base64url (43 characters); the bound only stops junk.
const RESET_TOKEN_MAX_LENGTH = 128;

export const resetPasswordRequestSchema = z.object({
  token: z.string().min(1, 'The reset link is missing its token.').max(RESET_TOKEN_MAX_LENGTH),
  password: passwordInputSchema,
});

export type ResetPasswordRequest = z.infer<typeof resetPasswordRequestSchema>;

// GET /api/v1/auth/me: the signed-in user and their workspace (UC-02 step 8).
export const meResponseSchema = z.object({
  user: publicUserSchema,
  workspace: publicWorkspaceSchema,
  // SRS §3.7 / ADR-007 decision 22: the dashboard is gated on this for the current login.
  session: z.object({ disclaimerAccepted: z.boolean() }),
});

export type MeResponse = z.infer<typeof meResponseSchema>;

// GET /api/v1/workspaces/current: the workspace summary for the dashboard (UC-02 step 8).
export const currentWorkspaceResponseSchema = z.object({
  workspace: publicWorkspaceSchema,
  userCount: z.number().int().nonnegative(),
});

export type CurrentWorkspaceResponse = z.infer<typeof currentWorkspaceResponseSchema>;

// PATCH /api/v1/users/:id/role (SRS-07).
export const changeRoleRequestSchema = z.object({ role: z.enum(USER_ROLES) });

export type ChangeRoleRequest = z.infer<typeof changeRoleRequestSchema>;

export const changeRoleResponseSchema = z.object({ user: publicUserSchema });

export type ChangeRoleResponse = z.infer<typeof changeRoleResponseSchema>;

export const loginResponseSchema = accessTokenResponseSchema.extend({
  user: publicUserSchema,
  workspace: publicWorkspaceSchema,
});

export type LoginResponse = z.infer<typeof loginResponseSchema>;
