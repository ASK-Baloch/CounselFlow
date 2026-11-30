import { pino, type Logger } from 'pino';

// Credentials must never reach the logs (CLAUDE.md §6): bearer tokens and cookies are redacted.
const REDACTED_PATHS = [
  'req.headers.authorization',
  'req.headers.cookie',
  'res.headers["set-cookie"]',
];

export function createLogger(level: string): Logger {
  return pino({ level, base: { service: 'gateway' }, redact: REDACTED_PATHS });
}
