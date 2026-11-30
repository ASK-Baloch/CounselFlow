import express from 'express';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { gatewayHealthResponseSchema } from '@counselflow/shared';
import { createErrorHandler } from '../src/middleware/errorHandler.js';
import { createLogger } from '../src/lib/logger.js';
import { TEST_WEB_ORIGIN, buildTestApp } from './helpers.js';

describe('GET /health', () => {
  it('returns 200 and db "up" when the database is connected', async () => {
    const res = await request(buildTestApp({}, () => 'up')).get('/health');
    expect(res.status).toBe(200);
    expect(gatewayHealthResponseSchema.parse(res.body)).toEqual({
      status: 'ok',
      service: 'gateway',
      db: 'up',
    });
  });

  it('returns 503 and db "down" when the database is unavailable', async () => {
    const res = await request(buildTestApp({}, () => 'down')).get('/health');
    expect(res.status).toBe(503);
    expect(gatewayHealthResponseSchema.parse(res.body)).toEqual({
      status: 'degraded',
      service: 'gateway',
      db: 'down',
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
