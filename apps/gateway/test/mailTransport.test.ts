import { pino } from 'pino';
import { describe, expect, it } from 'vitest';
import { createMailer, warnIfMailDisabled } from '../src/mail/createMailer.js';
import { DisabledMailer } from '../src/mail/disabledMailer.js';
import { FileMailer } from '../src/mail/fileMailer.js';

function capturingLogger() {
  const lines: string[] = [];
  const logger = pino({ level: 'info' }, { write: (line: string) => lines.push(line) });
  return { logger, lines };
}

const config = { DEV_MAIL_DIR: '.dev-mail-test-unused', PASSWORD_RESET_TTL_SECONDS: 1800 };
const now = () => new Date(Date.UTC(2026, 11, 8, 9, 0, 0));

describe('mail transport (owner decision 2026-12-08: disabled on the 3j test deployment)', () => {
  it('creates the mailer named by MAIL_TRANSPORT', () => {
    const { logger } = capturingLogger();
    expect(createMailer({ ...config, MAIL_TRANSPORT: 'file' }, logger, now)).toBeInstanceOf(
      FileMailer,
    );
    expect(createMailer({ ...config, MAIL_TRANSPORT: 'disabled' }, logger, now)).toBeInstanceOf(
      DisabledMailer,
    );
  });

  it('sends nothing and warns without the recipient, link or token', async () => {
    const { logger, lines } = capturingLogger();
    await new DisabledMailer(logger).sendPasswordReset({
      to: 'ahmed@khanco.example',
      fullName: 'Ahmed Khan',
      resetUrl: 'https://app.example/reset-password#token=secret-token-value',
      expiresAt: now(),
    });
    expect(lines).toHaveLength(1);
    const entry = JSON.parse(lines[0] ?? '{}') as Record<string, unknown>;
    expect(entry).toMatchObject({ level: 40, event: 'mail_disabled', kind: 'password_reset' });
    expect(lines[0]).not.toMatch(/ahmed|Khan|secret-token-value|reset-password/);
  });

  it('warns at boot only when mail is disabled', () => {
    const disabled = capturingLogger();
    expect(warnIfMailDisabled({ MAIL_TRANSPORT: 'disabled' }, disabled.logger)).toBe(true);
    expect(disabled.lines).toHaveLength(1);
    expect(JSON.parse(disabled.lines[0] ?? '{}')).toMatchObject({
      level: 40,
      event: 'mail_disabled',
    });

    const file = capturingLogger();
    expect(warnIfMailDisabled({ MAIL_TRANSPORT: 'file' }, file.logger)).toBe(false);
    expect(file.lines).toHaveLength(0);
  });
});
