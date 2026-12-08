import type { Logger } from 'pino';
import type { Mailer, PasswordResetEmail } from './mailer.js';

/**
 * For deployments with no email delivery yet (Phase 3 test deployment on Render free, which
 * blocks outbound SMTP; owner decision 2026-12-08). Nothing is sent, so the caller still gets the
 * usual generic 202 and no account information leaks (UC-04 alternative 1). The warning carries
 * no recipient, link or token (CLAUDE.md §6); /health reports `mail: "disabled"` as well.
 */
export class DisabledMailer implements Mailer {
  constructor(private readonly logger: Logger) {}

  sendPasswordReset(_email: PasswordResetEmail): Promise<void> {
    this.logger.warn(
      { event: 'mail_disabled', kind: 'password_reset' },
      'Password reset email not sent: MAIL_TRANSPORT is disabled',
    );
    return Promise.resolve();
  }
}
