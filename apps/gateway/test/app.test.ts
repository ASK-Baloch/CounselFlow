import express from 'express';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { gatewayHealthResponseSchema } from '@counselflow/shared';
import { createErrorHandler } from '../src/middleware/errorHandler.js';
import { createLogger } from '../src/lib/logger.js';
import { AccessTokens } from '../src/auth/tokens.js';
import { TEST_JWT_SECRET, TEST_WEB_ORIGIN, TestClock, buildTestApp } from './helpers.js';

describe('GET /health', () => {
  it('returns 200 and db "up" when the database is connected', async () => {
    const res = await request(buildTestApp({}, () => 'up')).get('/health');
    expect(res.status).toBe(200);
    expect(gatewayHealthResponseSchema.parse(res.body)).toEqual({
      status: 'ok',
      service: 'gateway',
      db: 'up',
      mail: 'file',
    });
  });

  it('reports a disabled mail transport so it cannot go unnoticed', async () => {
    const res = await request(buildTestApp({ MAIL_TRANSPORT: 'disabled' })).get('/health');
    expect(res.status).toBe(200);
    expect(gatewayHealthResponseSchema.parse(res.body).mail).toBe('disabled');
  });

  it('returns 503 and db "down" when the database is unavailable', async () => {
    const res = await request(buildTestApp({}, () => 'down')).get('/health');
    expect(res.status).toBe(503);
    expect(gatewayHealthResponseSchema.parse(res.body)).toEqual({
      status: 'degraded',
      service: 'gateway',
      db: 'down',
      mail: 'file',
    });
  });
});

describe('security middleware', () => {
  it('sets helmet security headers and hides x-powered-by', async () => {
    const res = await request(buildTestApp()).get('/health');
    expect(res.headers['x-content-type-options']).toBe('nosniff');
    expect(res.headers['content-security-policy']).toBeDefined();
    expect(res.headers['strict-transport-security']).toBeDefined();
    expect(res.headers['x-powered-by']).toBeUndefined();
  });

  it('allows the configured frontend origin with credentials', async () => {
    const res = await request(buildTestApp()).get('/health').set('Origin', TEST_WEB_ORIGIN);
    expect(res.headers['access-control-allow-origin']).toBe(TEST_WEB_ORIGIN);
    expect(res.headers['access-control-allow-credentials']).toBe('true');
  });

  it('does not grant CORS access to any other origin', async () => {
    const res = await request(buildTestApp()).get('/health').set('Origin', 'https://evil.example');
    expect(res.headers['access-control-allow-origin']).not.toBe('https://evil.example');
  });

  it('returns 429 with the standard error shape once the rate limit is exceeded', async () => {
    const app = buildTestApp({ RATE_LIMIT_MAX: 2 });
    await request(app).get('/health').expect(200);
    await request(app).get('/health').expect(200);
    const res = await request(app).get('/health');
    expect(res.status).toBe(429);
    expect(res.body).toEqual({
      error: { code: 'RATE_LIMITED', message: 'Too many requests. Please try again later.' },
    });
    expect(res.headers['ratelimit-policy']).toBeDefined();
  });
});

describe('two-tier rate limit (deviation C29)', () => {
  const tokens = new AccessTokens(TEST_JWT_SECRET, 15 * 60, () => new Date());
  const tokenFor = (sub: string): Promise<string> =>
    tokens.sign({ sub, wid: 'b'.repeat(24), role: 'standard', sid: 'c'.repeat(24) });
  const limits = { RATE_LIMIT_MAX: 2, RATE_LIMIT_AUTHENTICATED_MAX: 4 };

  it('counts a signed-in user against the per-user limit, not the per-IP one', async () => {
    const app = buildTestApp(limits);
    const auth = `Bearer ${await tokenFor('a'.repeat(24))}`;
    for (let i = 0; i < 4; i += 1) {
      await request(app).get('/health').set('Authorization', auth).expect(200);
    }
    const blocked = await request(app).get('/health').set('Authorization', auth);
    expect(blocked.status).toBe(429);
    expect(blocked.body.error.code).toBe('RATE_LIMITED');
    // The same IP without a token still has its own full SRS budget.
    await request(app).get('/health').expect(200);
    await request(app).get('/health').expect(200);
    expect((await request(app).get('/health')).status).toBe(429);
  });

  it('gives each user their own budget', async () => {
    const app = buildTestApp(limits);
    const first = `Bearer ${await tokenFor('a'.repeat(24))}`;
    const second = `Bearer ${await tokenFor('d'.repeat(24))}`;
    for (let i = 0; i < 4; i += 1) {
      await request(app).get('/health').set('Authorization', first).expect(200);
    }
    await request(app).get('/health').set('Authorization', second).expect(200);
  });

  it.each([
    ['a malformed token', 'Bearer not-a-jwt'],
    ['a token signed with another key', 'other-key'],
    ['a non-bearer scheme', 'Basic dXNlcjpwYXNz'],
  ])('keeps %s on the per-IP limit', async (_label, value) => {
    const app = buildTestApp(limits);
    const header =
      value === 'other-key'
        ? `Bearer ${await new AccessTokens('y'.repeat(48), 900, () => new Date()).sign({
            sub: 'a'.repeat(24),
            wid: 'b'.repeat(24),
            role: 'admin',
            sid: 'c'.repeat(24),
          })}`
        : value;
    await request(app).get('/health').set('Authorization', header).expect(200);
    await request(app).get('/health').set('Authorization', header).expect(200);
    expect((await request(app).get('/health').set('Authorization', header)).status).toBe(429);
  });

  it('keeps an expired token on the per-IP limit', async () => {
    const clock = new TestClock();
    const app = buildTestApp(limits, () => 'up', clock.now);
    const expired = await new AccessTokens(TEST_JWT_SECRET, 60, clock.now).sign({
      sub: 'a'.repeat(24),
      wid: 'b'.repeat(24),
      role: 'standard',
      sid: 'c'.repeat(24),
    });
    clock.advanceSeconds(120);
    const auth = `Bearer ${expired}`;
    await request(app).get('/health').set('Authorization', auth).expect(200);
    await request(app).get('/health').set('Authorization', auth).expect(200);
    expect((await request(app).get('/health').set('Authorization', auth)).status).toBe(429);
  });
});

describe('error handling', () => {
  it('unknown routes return 404 with the standard error shape', async () => {
    const res = await request(buildTestApp()).get('/does-not-exist');
    expect(res.status).toBe(404);
    expect(res.body).toEqual({ error: { code: 'NOT_FOUND', message: 'Route not found' } });
  });

  it('malformed JSON returns 400 VALIDATION_ERROR', async () => {
    const res = await request(buildTestApp())
      .post('/health')
      .set('Content-Type', 'application/json')
      .send('{"broken":');
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');
  });

  it('unexpected errors return 500 without leaking the message or stack', async () => {
    const app = express();
    app.get('/boom', () => {
      throw new Error('secret internal detail');
    });
    app.use(createErrorHandler(createLogger('silent')));

    const res = await request(app).get('/boom');
    expect(res.status).toBe(500);
    expect(res.body).toEqual({
      error: { code: 'INTERNAL_ERROR', message: 'Internal server error' },
    });
    expect(JSON.stringify(res.body)).not.toContain('secret internal detail');
  });
});
