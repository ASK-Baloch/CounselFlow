import { describe, expect, it } from 'vitest';
import { loadEnv } from '../src/config/env.js';

describe('loadEnv', () => {
  it('applies defaults when variables are absent', () => {
    expect(loadEnv({})).toEqual({ NODE_ENV: 'development', PORT: 5000, LOG_LEVEL: 'info' });
  });

  it('rejects an invalid port', () => {
    expect(() => loadEnv({ PORT: 'abc' })).toThrow(/Invalid gateway environment/);
  });
});
