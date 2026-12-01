// Deviation C11: NIST SP 800-63B Rev 4 password rules for single-factor passwords.
// Shared so the web form and the gateway report the same rules with the same wording.
export const PASSWORD_MIN_LENGTH = 15;
export const PASSWORD_MAX_LENGTH = 64;
// bcrypt silently ignores input beyond 72 bytes, so longer passwords would be truncated.
export const PASSWORD_MAX_BYTES = 72;

export type PasswordRule =
  'too_short' | 'too_long' | 'too_many_bytes' | 'contains_email' | 'common';

export interface PasswordViolation {
  rule: PasswordRule;
  message: string;
}

const MESSAGES: Record<PasswordRule, string> = {
  too_short: `Use at least ${PASSWORD_MIN_LENGTH} characters.`,
  too_long: `Use at most ${PASSWORD_MAX_LENGTH} characters.`,
  too_many_bytes: `Use fewer special characters: the password is too long once encoded (maximum ${PASSWORD_MAX_BYTES} bytes).`,
  contains_email: 'The password must not contain your email address.',
  common: 'This password is too common. Choose a different one.',
};

// Code points, not UTF-16 units, so an emoji counts as one character (NIST counts characters).
function characterCount(value: string): number {
  return Array.from(value).length;
}

function utf8ByteLength(value: string): number {
  return new TextEncoder().encode(value).length;
}

/**
 * Returns every rule the password breaks, in a stable order. `isCommon` is supplied by the
 * caller because the blocklist lives on the server only.
 */
export function checkPassword(
  password: string,
  email: string,
  isCommon: (lowercasedPassword: string) => boolean = () => false,
): PasswordViolation[] {
  const rules: PasswordRule[] = [];
  const length = characterCount(password);
  if (length < PASSWORD_MIN_LENGTH) rules.push('too_short');
  if (length > PASSWORD_MAX_LENGTH) rules.push('too_long');
  if (utf8ByteLength(password) > PASSWORD_MAX_BYTES) rules.push('too_many_bytes');

  const lowered = password.toLowerCase();
  const normalisedEmail = email.trim().toLowerCase();
  if (normalisedEmail.length > 0 && lowered.includes(normalisedEmail)) rules.push('contains_email');
  if (isCommon(lowered)) rules.push('common');

  return rules.map((rule) => ({ rule, message: MESSAGES[rule] }));
}
