import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { healthResponseSchema } from '@counselflow/shared';
import { createApp } from '../src/app.js';
import { createLogger } from '../src/lib/logger.js';

const app = createApp(createLogger('silent'));

describe('gateway app', () => {
  it('GET /health returns a valid health payload', async () => {
    const res = await request(app).get('/health');
    expect(res.status).toBe(200);
    expect(healthResponseSchema.parse(res.body)).toEqual({ status: 'ok', service: 'gateway' });
  });

  it('unknown routes return the standard error shape', async () => {
    const res = await request(app).get('/does-not-exist');
    expect(res.status).toBe(404);
    expect(res.body).toEqual({ error: { code: 'NOT_FOUND', message: 'Route not found' } });
  });

  it('does not expose the x-powered-by header', async () => {
    const res = await request(app).get('/health');
    expect(res.headers['x-powered-by']).toBeUndefined();
  });
});
