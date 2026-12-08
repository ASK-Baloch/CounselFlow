import type { Logger } from 'pino';
import type { Env } from '../config/env.js';
import { DisabledMailer } from './disabledMailer.js';
import { FileMailer } from './fileMailer.js';
import type { Mailer } from './mailer.js';

const SECONDS_PER_MINUTE = 60;

type MailConfig = Pick<Env, 'MAIL_TRANSPORT' | 'DEV_MAIL_DIR' | 'PASSWORD_RESET_TTL_SECONDS'>;

/** The mailer named by MAIL_TRANSPORT. */
export function createMailer(config: MailConfig, logger: Logger, now: () => Date): Mailer {
  switch (config.MAIL_TRANSPORT) {
    case 'file':
      return new FileMailer(
        config.DEV_MAIL_DIR,
        Math.round(config.PASSWORD_RESET_TTL_SECONDS / SECONDS_PER_MINUTE),
        now,
      );
    case 'disabled':
      return new DisabledMailer(logger);
  }
}

/** Boot-time warning, so a deployment without email cannot go unnoticed (owner decision). */
export function warnIfMailDisabled(config: Pick<Env, 'MAIL_TRANSPORT'>, logger: Logger): boolean {
  if (config.MAIL_TRANSPORT !== 'disabled') return false;
  logger.warn(
    { event: 'mail_disabled' },
    'MAIL_TRANSPORT is disabled: password reset emails will not be sent (UC-04)',
  );
  return true;
}
