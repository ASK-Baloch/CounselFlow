import { describe, expect, it } from 'vitest';
import { checkPassword } from '../src/password.js';

const EMAIL = 'ahmed@khanco.example';

function rules(password: string, isCommon?: (p: string) => boolean): string[] {
  return checkPassword(password, EMAIL, isCommon).map((v) => v.rule);
}

describe('checkPassword (C11, NIST SP 800-63B Rev 4)', () => {
  it('accepts a 15-character password with no composition rules', () => {
    expect(rules('aaaaaaaaaaaaaab')).toEqual([]);
  });

  it('rejects fewer than 15 characters', () => {
    expect(rules('aaaaaaaaaaaaab')).toEqual(['too_short']);
  });

  it('rejects more than 64 characters', () => {
    expect(rules('a'.repeat(65))).toContain('too_long');
  });

  it('counts characters, not UTF-16 units, but enforces the 72-byte bcrypt limit', () => {
    // 15 emoji = 15 characters (passes length) but 60 bytes (passes bytes).
    expect(rules('😀'.repeat(15))).toEqual([]);
    // 19 emoji = 76 bytes: within 64 characters but over 72 bytes.
    expect(rules('😀'.repeat(19))).toEqual(['too_many_bytes']);
  });

  it('rejects a password containing the email, case-insensitively', () => {
    expect(rules(`x-${EMAIL.toUpperCase()}-x`)).toContain('contains_email');
  });

  it('uses the supplied common-password check on the lowercased value', () => {
    const seen: string[] = [];
    expect(
      rules('ABCDEFGHIJKLMNOP', (p) => {
        seen.push(p);
        return true;
      }),
    ).toEqual(['common']);
    expect(seen).toEqual(['abcdefghijklmnop']);
  });

  it('returns a message for every rule', () => {
    for (const v of checkPassword('short', EMAIL)) expect(v.message.length).toBeGreaterThan(0);
  });
});
