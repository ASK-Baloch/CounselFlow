import type { RequestHandler } from 'express';

// CLAUDE.md §7: strip `$`-prefixed (and dotted) keys so user input can never become a MongoDB
// query operator such as { "$gt": "" }. Schemas reject wrong types too; this is defence in depth.
function isOperatorKey(key: string): boolean {
  return key.startsWith('$') || key.includes('.');
}

function stripOperators(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(stripOperators);
  if (value !== null && typeof value === 'object') {
    const clean: Record<string, unknown> = {};
    for (const [key, inner] of Object.entries(value)) {
      if (!isOperatorKey(key)) clean[key] = stripOperators(inner);
    }
    return clean;
  }
  return value;
}

export const sanitizeBody: RequestHandler = (req, _res, next) => {
  if (req.body !== undefined) req.body = stripOperators(req.body);
  next();
};
