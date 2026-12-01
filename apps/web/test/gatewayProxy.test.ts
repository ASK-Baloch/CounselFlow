// @vitest-environment node
import { errorResponseSchema } from '@counselflow/shared';
import { describe, expect, it } from 'vitest';
import { GET, POST } from '@/app/api/[...path]/route';
import { gatewayRewrites } from '../next.config';

describe('gateway proxy (ADR-007 decision 1)', () => {
  it('proxies /api/* to GATEWAY_URL before local routes when configured', () => {
    expect(gatewayRewrites('http://localhost:5000/').beforeFiles).toEqual([
      { source: '/api/:path*', destination: 'http://localhost:5000/api/:path*' },
    ]);
  });

  it('adds no rewrite when GATEWAY_URL is unset or blank', () => {
    expect(gatewayRewrites(undefined).beforeFiles).toEqual([]);
    expect(gatewayRewrites('   ').beforeFiles).toEqual([]);
  });

  it('without a gateway, every API call gets 503 SERVICE_UNAVAILABLE', async () => {
    for (const handler of [GET, POST]) {
      const res = handler();
      expect(res.status).toBe(503);
      expect(errorResponseSchema.parse(await res.json()).error.code).toBe('SERVICE_UNAVAILABLE');
    }
  });
});
