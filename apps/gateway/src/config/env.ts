import { z } from 'zod';

// SRS §3.4: the API gateway limits each IP to 100 requests per 15-minute window.
const SRS_RATE_LIMIT_WINDOW_MS = 15 * 60 * 1000;
const SRS_RATE_LIMIT_MAX = 100;

const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().min(1).max(65535).default(5000),
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).default('info'),
  MONGODB_URI: z
    .string()
    .regex(/^mongodb(\+srv)?:\/\/\S+$/, 'must be a mongodb:// or mongodb+srv:// connection string'),
  MONGODB_DB_NAME: z.string().min(1),
  WEB_ORIGIN: z.url({ protocol: /^https?$/ }),
  // Number of reverse proxies in front of the gateway (Render, the Next.js proxy), so that
  // rate limiting keys on the real client IP instead of the proxy's.
  TRUST_PROXY_HOPS: z.coerce.number().int().min(0).default(0),
  RATE_LIMIT_WINDOW_MS: z.coerce.number().int().positive().default(SRS_RATE_LIMIT_WINDOW_MS),
  RATE_LIMIT_MAX: z.coerce.number().int().positive().default(SRS_RATE_LIMIT_MAX),
});

export type Env = z.infer<typeof envSchema>;

export function loadEnv(source: NodeJS.ProcessEnv = process.env): Env {
  const result = envSchema.safeParse(source);
  if (!result.success) {
    // Fail fast at boot: a misconfigured gateway must never start serving traffic.
    throw new Error(`Invalid gateway environment:\n${z.prettifyError(result.error)}`);
  }
  return result.data;
}
