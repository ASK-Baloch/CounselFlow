import { createHash, randomBytes } from 'node:crypto';
import { USER_ROLES } from '@counselflow/shared';
import { SignJWT, jwtVerify } from 'jose';
import { z } from 'zod';
import { HttpError } from '../lib/httpError.js';

// ADR-007 decision 7.
export const ACCESS_TOKEN_ISSUER = 'counselflow-gateway';
export const ACCESS_TOKEN_AUDIENCE = 'counselflow-web';
const ACCESS_TOKEN_ALGORITHM = 'HS256';
// ADR-007 decision 6: 32 random bytes for opaque refresh tokens.
const REFRESH_TOKEN_BYTES = 32;

const objectIdString = z.string().regex(/^[a-f0-9]{24}$/);

const accessTokenClaimsSchema = z.object({
  sub: objectIdString,
  wid: objectIdString,
  role: z.enum(USER_ROLES),
  sid: objectIdString,
});

export type AccessTokenClaims = z.infer<typeof accessTokenClaimsSchema>;

export function tokenInvalid(): HttpError {
  return new HttpError(401, 'TOKEN_INVALID', 'Your session is invalid or has expired.');
}

export class AccessTokens {
  private readonly key: Uint8Array;

  constructor(
    secret: string,
    private readonly ttlSeconds: number,
    private readonly now: () => Date,
  ) {
    this.key = new TextEncoder().encode(secret);
  }

  get expiresInSeconds(): number {
    return this.ttlSeconds;
  }

  sign(claims: AccessTokenClaims): Promise<string> {
    const issuedAt = Math.floor(this.now().getTime() / 1000);
    return new SignJWT({ wid: claims.wid, role: claims.role, sid: claims.sid })
      .setProtectedHeader({ alg: ACCESS_TOKEN_ALGORITHM, typ: 'JWT' })
      .setSubject(claims.sub)
      .setIssuer(ACCESS_TOKEN_ISSUER)
      .setAudience(ACCESS_TOKEN_AUDIENCE)
      .setIssuedAt(issuedAt)
      .setExpirationTime(issuedAt + this.ttlSeconds)
      .sign(this.key);
  }

  /** Verifies signature, algorithm, issuer, audience and expiry; any failure is a 401. */
  async verify(token: string): Promise<AccessTokenClaims> {
    try {
      const { payload } = await jwtVerify(token, this.key, {
        algorithms: [ACCESS_TOKEN_ALGORITHM],
        issuer: ACCESS_TOKEN_ISSUER,
        audience: ACCESS_TOKEN_AUDIENCE,
        currentDate: this.now(),
      });
      return accessTokenClaimsSchema.parse(payload);
    } catch {
      throw tokenInvalid();
    }
  }
}

export function generateOpaqueToken(): string {
  return randomBytes(REFRESH_TOKEN_BYTES).toString('base64url');
}

/** Only this SHA-256 hash is ever stored (deviations C6 and C7). */
export function hashToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}
