import { Schema, model, type HydratedDocument, type InferSchemaType } from 'mongoose';

// Chapter 3 Figure 3.12 (sessions) with deviation C6: the raw token (`jwtToken`) is never
// stored. `tokenHash` holds a SHA-256 hash of the opaque refresh token; `familyId` groups a
// rotation chain so reuse of an old token can revoke the whole family.
const sessionSchema = new Schema(
  {
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    tokenHash: { type: String, required: true },
    familyId: { type: String, required: true },
    // Sliding idle timeout (7 days), extended on each rotation but never past absoluteExpiresAt.
    expiresAt: { type: Date, required: true },
    // ADR-007 decision 3: 30 days after the family's original login; copied to every rotation.
    absoluteExpiresAt: { type: Date, required: true },
    // Set when this session's refresh token is used up (rotation) or the session is revoked.
    revokedAt: { type: Date, default: null },
    // ADR-007 decision 3 / C9: set on EVERY session of a login chain when the whole login is
    // ended (logout, reuse detection, role change, password reset). Access tokens are checked
    // against this, so rotation in one tab never invalidates another tab's access token.
    familyRevokedAt: { type: Date, default: null },
    // SRS §3.7 (ADR-007 decision 22): when the "not legal advice" notice was accepted for this
    // login; copied to every rotation, so one acceptance covers all tabs of the same login.
    disclaimerAcceptedAt: { type: Date, default: null },
    ipAddress: { type: String, default: null },
    userAgent: { type: String, default: null },
  },
  { collection: 'sessions', timestamps: true },
);

// Chapter 3 index summary: userId, expiresAt (TTL). Plus tokenHash (unique) for refresh
// lookups and familyId for revoking a rotation chain.
sessionSchema.index({ userId: 1 });
// expireAfterSeconds 0: MongoDB deletes each session once its own expiresAt has passed.
sessionSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });
sessionSchema.index({ tokenHash: 1 }, { unique: true });
sessionSchema.index({ familyId: 1 });

export type Session = InferSchemaType<typeof sessionSchema>;
export type SessionDocument = HydratedDocument<Session>;
export const SessionModel = model('Session', sessionSchema);
