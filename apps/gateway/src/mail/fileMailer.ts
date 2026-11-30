import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { renderPasswordResetText, type Mailer, type PasswordResetEmail } from './mailer.js';

/**
 * Development mailer (ADR-007 decision 13): writes each email to a file in a gitignored folder so
 * a developer can open the reset link. It never logs the message, because the link carries a
 * live token (CLAUDE.md §6). Not allowed in production (enforced in config/env.ts).
 */
export class FileMailer implements Mailer {
  constructor(
    private readonly directory: string,
    private readonly ttlMinutes: number,
    private readonly now: () => Date,
  ) {}

  async sendPasswordReset(email: PasswordResetEmail): Promise<void> {
    await mkdir(this.directory, { recursive: true });
    const stamp = this.now().toISOString().replace(/[:.]/g, '-');
    const safeRecipient = email.to.replace(/[^a-z0-9@._-]/gi, '_');
    const body = [
      `To: ${email.to}`,
      'Subject: Reset your CounselFlow password',
      '',
      renderPasswordResetText(email, this.ttlMinutes),
      '',
    ].join('\n');
    await writeFile(join(this.directory, `${stamp}-password-reset-${safeRecipient}.txt`), body, {
      encoding: 'utf8',
      flag: 'wx',
    });
  }
}
