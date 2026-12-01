/**
 * Outgoing email, kept behind an interface so the real SMTP transport can be added later without
 * touching the auth flow (Phase 1d: SMTP is stubbed).
 */
export interface PasswordResetEmail {
  to: string;
  fullName: string;
  resetUrl: string;
  expiresAt: Date;
}

export interface Mailer {
  /** Resolves once the message has been handed off; rejects if it could not be sent. */
  sendPasswordReset(email: PasswordResetEmail): Promise<void>;
}

export function renderPasswordResetText(email: PasswordResetEmail, ttlMinutes: number): string {
  return [
    `Hello ${email.fullName},`,
    '',
    'We received a request to reset the password for your CounselFlow account.',
    `Open this link to choose a new password. It expires in ${ttlMinutes} minutes and can be used once:`,
    '',
    email.resetUrl,
    '',
    'If you did not ask for this, you can ignore this email; your password will not change.',
    '',
    'CounselFlow',
  ].join('\n');
}
