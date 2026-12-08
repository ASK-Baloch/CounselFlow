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
  const base = { status: 'ok', service: 'gateway', db: 'up', mail: 'file' };

  it('accepts ok/up and degraded/down payloads, with either mail transport', () => {
    expect(gatewayHealthResponseSchema.safeParse(base).success).toBe(true);
    expect(
      gatewayHealthResponseSchema.safeParse({ ...base, status: 'degraded', db: 'down' }).success,
    ).toBe(true);
    expect(gatewayHealthResponseSchema.safeParse({ ...base, mail: 'disabled' }).success).toBe(true);
  });

  it('rejects a missing or unknown db status', () => {
    expect(gatewayHealthResponseSchema.safeParse({ ...base, db: undefined }).success).toBe(false);
    expect(gatewayHealthResponseSchema.safeParse({ ...base, db: 'maybe' }).success).toBe(false);
  });

  it('rejects a missing or unknown mail transport', () => {
    expect(gatewayHealthResponseSchema.safeParse({ ...base, mail: undefined }).success).toBe(false);
    expect(gatewayHealthResponseSchema.safeParse({ ...base, mail: 'smtp' }).success).toBe(false);
  });
});
