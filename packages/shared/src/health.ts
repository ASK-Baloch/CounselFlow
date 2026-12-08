import { z } from 'zod';

export const healthResponseSchema = z.object({
  status: z.literal('ok'),
  service: z.string().min(1),
});

export type HealthResponse = z.infer<typeof healthResponseSchema>;

export const databaseStatusSchema = z.enum(['up', 'down']);

// The gateway's mail transport. `disabled` (no email sent) is reported so a deployment without
// email delivery cannot go unnoticed (owner decision 2026-12-08).
export const mailTransportSchema = z.enum(['file', 'disabled']);

export type MailTransport = z.infer<typeof mailTransportSchema>;

export const gatewayHealthResponseSchema = z.object({
  status: z.enum(['ok', 'degraded']),
  service: z.literal('gateway'),
  db: databaseStatusSchema,
  mail: mailTransportSchema,
});

export type GatewayHealthResponse = z.infer<typeof gatewayHealthResponseSchema>;
