import { FlatCompat } from '@eslint/eslintrc';
import js from '@eslint/js';
import prettier from 'eslint-config-prettier';
import globals from 'globals';
import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import tseslint from 'typescript-eslint';

const compat = new FlatCompat({ baseDirectory: dirname(fileURLToPath(import.meta.url)) });

const nextConfigs = compat
  .extends('next/core-web-vitals', 'next/typescript')
  .map((config) => ({ ...config, files: ['apps/web/**/*.{js,mjs,ts,tsx}'] }));

export default tseslint.config(
  {
    ignores: [
      '**/node_modules/**',
      '**/dist/**',
      '**/.next/**',
      '**/coverage/**',
      'apps/web/public/pdf-worker/**',
      'apps/web/next-env.d.ts',
      'services/**',
    ],
  },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    files: ['**/*.{js,mjs,cjs,ts,tsx}'],
    languageOptions: { globals: { ...globals.node } },
    rules: {
      // Underscore prefix marks a parameter or binding as intentionally unused (e.g. Express's 4-arg error handler).
      '@typescript-eslint/no-unused-vars': [
        'error',
        { argsIgnorePattern: '^_', varsIgnorePattern: '^_', destructuredArrayIgnorePattern: '^_' },
      ],
    },
  },
  {
    // Deviation C13: unscoped auth lookups may only be used inside the auth module. Every other
    // gateway file must use workspace-scoped data access.
    files: ['apps/gateway/src/**/*.ts'],
    ignores: ['apps/gateway/src/auth/**'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            {
              group: ['**/authLookups', '**/authLookups.js', '**/authLookups.ts'],
              message:
                'authLookups is unscoped and reserved for src/auth (deviation C13). Use a workspace-scoped function instead.',
            },
          ],
        },
      ],
    },
  },
  ...nextConfigs,
  {
    files: ['apps/web/**/*.{js,mjs,ts,tsx}'],
    languageOptions: { globals: { ...globals.browser } },
    settings: { next: { rootDir: 'apps/web/' } },
  },
  prettier,
);
