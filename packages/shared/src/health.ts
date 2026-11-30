import { z } from 'zod';

export const healthResponseSchema = z.object({
  status: z.literal('ok'),
  service: z.string().min(1),
});

export type HealthResponse = z.infer<typeof healthResponseSchema>;

export const databaseStatusSchema = z.enum(['up', 'down']);

export const gatewayHealthResponseSchema = z.object({
  status: z.enum(['ok', 'degraded']),
  service: z.literal('gateway'),
  db: databaseStatusSchema,
});

export type GatewayHealthResponse = z.infer<typeof gatewayHealthResponseSchema>;
