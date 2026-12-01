import { describe, expect, it } from 'vitest';
import { DEFAULT_AFTER_LOGIN, safeNextPath } from '@/lib/safeNextPath';

describe('safeNextPath (open-redirect guard)', () => {
  it.each([
    ['/dashboard', '/dashboard'],
    ['/documents/abc123', '/documents/abc123'],
    ['/matters?status=open', '/matters?status=open'],
    ['/settings#security', '/settings#security'],
  ])('accepts the relative path %s', (input, expected) => {
    expect(safeNextPath(input)).toBe(expected);
  });

  it.each([
    ['missing', null],
    ['empty', ''],
    ['no leading slash', 'dashboard'],
    ['protocol-relative', '//evil.com'],
    ['protocol-relative with path', '//evil.com/dashboard'],
    ['triple slash', '///evil.com'],
    ['slash-backslash', '/\\evil.com'],
    ['backslash-backslash', '\\\\evil.com'],
    ['backslash in path', '/dashboard\\..\\..\\evil'],
    ['absolute https URL', 'https://evil.com'],
    ['absolute http URL', 'http://evil.com/dashboard'],
    ['javascript scheme', 'javascript:alert(1)'],
    ['data scheme', 'data:text/html,hi'],
    ['tab trick', '/\t/evil.com'],
    ['newline trick', '/\n/evil.com'],
    ['leading space', ' /dashboard'],
    ['encoded double slash', '/%2F%2Fevil.com'],
    ['encoded leading double slash', '%2F%2Fevil.com'],
    ['encoded backslash', '/%5Cevil.com'],
    ['double-encoded double slash', '/%252F%252Fevil.com'],
    ['encoded tab', '/%09/evil.com'],
    ['encoded scheme', 'https%3A%2F%2Fevil.com'],
    ['malformed encoding', '/%E0%A4%A'],
  ])('rejects %s and falls back to /dashboard', (_label, input) => {
    expect(safeNextPath(input)).toBe(DEFAULT_AFTER_LOGIN);
  });
});
