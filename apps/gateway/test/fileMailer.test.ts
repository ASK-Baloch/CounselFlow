import { mkdtemp, readFile, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { FileMailer } from '../src/mail/fileMailer.js';

describe('FileMailer (development outbox, ADR-007 decision 13)', () => {
  let dir: string;

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'counselflow-mail-'));
  });

  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  it('writes the reset email, including the link and expiry, to a file', async () => {
    const outbox = join(dir, 'outbox');
    const mailer = new FileMailer(outbox, 30, () => new Date(Date.UTC(2026, 11, 1, 9, 0, 0)));
    await mailer.sendPasswordReset({
      to: 'ahmed@khanco.example',
      fullName: 'Ahmed Khan',
      resetUrl: 'http://localhost:3000/reset-password#token=abc123',
      expiresAt: new Date(Date.UTC(2026, 11, 1, 9, 30, 0)),
    });

    const files = await readdir(outbox);
    expect(files).toHaveLength(1);
    expect(files[0]).toMatch(/password-reset-ahmed@khanco\.example\.txt$/);
    const content = await readFile(join(outbox, files[0] ?? ''), 'utf8');
    expect(content).toContain('To: ahmed@khanco.example');
    expect(content).toContain('Hello Ahmed Khan,');
    expect(content).toContain('http://localhost:3000/reset-password#token=abc123');
    expect(content).toContain('expires in 30 minutes');
  });
});
