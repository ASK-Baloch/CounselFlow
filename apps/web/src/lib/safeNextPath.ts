export const DEFAULT_AFTER_LOGIN = '/dashboard';

// Undo percent-encoding a few times so "/%2F%2Fevil.com" or "/%252F..." cannot sneak past.
const MAX_DECODE_PASSES = 3;
const PLACEHOLDER_ORIGIN = 'https://counselflow.invalid';

function fullyDecode(value: string): string | null {
  let current = value;
  for (let i = 0; i < MAX_DECODE_PASSES; i++) {
    let decoded: string;
    try {
      decoded = decodeURIComponent(current);
    } catch {
      return null; // malformed encoding
    }
    if (decoded === current) return current;
    current = decoded;
  }
  return current;
}

/**
 * Open-redirect guard for the `next` parameter. Accepts only a same-site relative path that
 * starts with exactly one "/". Rejects (returning DEFAULT_AFTER_LOGIN):
 * protocol-relative "//host", backslash forms "/\host" that browsers treat like "//",
 * absolute URLs and schemes (https:, javascript:), whitespace or control characters (browsers
 * strip tabs and newlines, turning "/\t/host" into "//host"), and percent-encoded versions of
 * any of these.
 */
export function safeNextPath(raw: string | null | undefined): string {
  if (typeof raw !== 'string' || raw.length === 0) return DEFAULT_AFTER_LOGIN;

  for (const candidate of [raw, fullyDecode(raw)]) {
    if (candidate === null) return DEFAULT_AFTER_LOGIN;
    if (!candidate.startsWith('/')) return DEFAULT_AFTER_LOGIN;
    if (candidate.startsWith('//')) return DEFAULT_AFTER_LOGIN;
    if (candidate.includes('\\')) return DEFAULT_AFTER_LOGIN;
    // eslint-disable-next-line no-control-regex -- deliberately matching control characters
    if (/[\u0000-\u001f\u007f\s]/.test(candidate)) return DEFAULT_AFTER_LOGIN;
  }

  // Final check with the real URL parser: the path must stay on this origin.
  const resolved = new URL(raw, PLACEHOLDER_ORIGIN);
  if (resolved.origin !== PLACEHOLDER_ORIGIN) return DEFAULT_AFTER_LOGIN;
  return `${resolved.pathname}${resolved.search}${resolved.hash}`;
}
