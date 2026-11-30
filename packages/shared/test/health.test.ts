import { describe, expect, it } from 'vitest';
import { gatewayHealthResponseSchema, healthResponseSchema } from '../src/health.js';

describe('healthResponseSchema', () => {
  it('accepts a valid health payload', () => {
    expect(healthResponseSchema.parse({ status: 'ok', service: 'gateway' })).toEqual({
      status: 'ok',
      service: 'gateway',
    });
  });

  it('rejects an unknown status', () => {
    expect(healthResponseSchema.safeParse({ status: 'down', service: 'gateway' }).success).toBe(
      false,
    );
  });

  it('rejects an empty service name', () => {
    expect(healthResponseSchema.safeParse({ status: 'ok', service: '' }).success).toBe(false);
  });
});

describe('gatewayHealthResponseSchema', () => {
  it('accepts ok/up and degraded/down payloads', () => {
    expect(
      gatewayHealthResponseSchema.safeParse({ status: 'ok', service: 'gateway', db: 'up' }).success,
    ).toBe(true);
    expect(
      gatewayHealthResponseSchema.safeParse({ status: 'degraded', service: 'gateway', db: 'down' })
        .success,
    ).toBe(true);
  });

  it('rejects a missing or unknown db status', () => {
    expect(
      gatewayHealthResponseSchema.safeParse({ status: 'ok', service: 'gateway' }).success,
    ).toBe(false);
    expect(
      gatewayHealthResponseSchema.safeParse({ status: 'ok', service: 'gateway', db: 'maybe' })
        .success,
    ).toBe(false);
  });
});
