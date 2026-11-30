import { describe, expect, it } from 'vitest';
import { loadEnv } from '../src/config/env.js';

const required = {
  MONGODB_URI: 'mongodb+srv://user:pass@cluster.example.net/counselflow_db',
  MONGODB_DB_NAME: 'counselflow_db',
  WEB_ORIGIN: 'http://localhost:3000',
};

describe('loadEnv', () => {
  it('applies defaults, including the SRS rate limit of 100 requests per 15 minutes', () => {
    expect(loadEnv(required)).toEqual({
      ...required,
      NODE_ENV: 'development',
      PORT: 5000,
      LOG_LEVEL: 'info',
      TRUST_PROXY_HOPS: 0,
      RATE_LIMIT_WINDOW_MS: 900_000,
      RATE_LIMIT_MAX: 100,
    });
  });

  it.each(Object.keys(required))('fails fast and names %s when it is missing', (key) => {
    const env: Record<string, string> = { ...required };
    delete env[key];
    expect(() => loadEnv(env)).toThrow(new RegExp(`Invalid gateway environment[\\s\\S]*${key}`));
  });

  it('rejects a connection string that is not a MongoDB URI', () => {
    expect(() => loadEnv({ ...required, MONGODB_URI: 'postgres://x' })).toThrow(/MONGODB_URI/);
  });

  it('rejects a WEB_ORIGIN that is not an http(s) URL', () => {
    expect(() => loadEnv({ ...required, WEB_ORIGIN: 'ftp://localhost' })).toThrow(/WEB_ORIGIN/);
  });

  it('rejects an invalid port', () => {
    expect(() => loadEnv({ ...required, PORT: 'abc' })).toThrow(/PORT/);
  });

  it('does not include the connection string in the error message', () => {
    const secretUri = 'mongodb+srv://user:supersecret@cluster.example.net/db';
    let message = '';
    try {
      loadEnv({ ...required, MONGODB_URI: secretUri, PORT: 'abc' });
    } catch (err) {
      message = err instanceof Error ? err.message : String(err);
    }
    expect(message).toMatch(/PORT/);
    expect(message).not.toContain('supersecret');
  });
});
