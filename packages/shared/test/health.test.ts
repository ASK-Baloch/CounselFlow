import { describe, expect, it } from 'vitest';
import { healthResponseSchema } from '../src/health.js';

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
