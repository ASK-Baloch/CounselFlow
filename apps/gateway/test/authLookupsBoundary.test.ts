import { ESLint } from 'eslint';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

// Deviation C13: prove the lint rule actually stops non-auth code importing unscoped lookups.
const repoRoot = fileURLToPath(new URL('../../../', import.meta.url));
const IMPORT_LINE = "import { findUserByEmailForAuth } from '../auth/authLookups.js';\n";

async function ruleIdsFor(relativePath: string, code: string): Promise<string[]> {
  const eslint = new ESLint({ cwd: repoRoot });
  const [result] = await eslint.lintText(code, { filePath: `${repoRoot}${relativePath}` });
  return (result?.messages ?? []).map((m) => m.ruleId ?? '');
}

describe('authLookups import boundary (C13)', { timeout: 60_000 }, () => {
  it('forbids importing authLookups outside src/auth', async () => {
    const ids = await ruleIdsFor(
      'apps/gateway/src/workspaces/example.ts',
      `${IMPORT_LINE}export const f = findUserByEmailForAuth;\n`,
    );
    expect(ids).toContain('no-restricted-imports');
  });

  it('allows importing authLookups inside src/auth', async () => {
    const ids = await ruleIdsFor(
      'apps/gateway/src/auth/example.ts',
      "import { findUserByEmailForAuth } from './authLookups.js';\nexport const f = findUserByEmailForAuth;\n",
    );
    expect(ids).not.toContain('no-restricted-imports');
  });
});
