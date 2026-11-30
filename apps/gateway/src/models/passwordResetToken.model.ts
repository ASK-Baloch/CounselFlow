import { Schema, model, type HydratedDocument, type InferSchemaType } from 'mongoose';

// Chapter 3 Figure 3.12 (password_reset_tokens) with deviation C7: `tokenCode` is replaced by
// `tokenHash`, a SHA-256 hash of a random 32-byte token. The raw token exists only in the email.
const passwordResetTokenSchema = new Schema(
  {
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    tokenHash: { type: String, required: true },
    expiresAt: { type: Date, required: true },
    isUsed: { type: Boolean, required: true, default: false },
  },
  { collection: 'password_reset_tokens', timestamps: true },
);

// Chapter 3 index summary: tokenCode (unique) -> tokenHash (unique), expiresAt (TTL).
// The 30-minute lifetime (SRS-08) is set per token in expiresAt; expireAfterSeconds 0 deletes
// each document once that moment passes. userId is indexed to invalidate a user's earlier tokens.
passwordResetTokenSchema.index({ tokenHash: 1 }, { unique: true });
passwordResetTokenSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });
passwordResetTokenSchema.index({ userId: 1 });

export type PasswordResetToken = InferSchemaType<typeof passwordResetTokenSchema>;
export type PasswordResetTokenDocument = HydratedDocument<PasswordResetToken>;
export const PasswordResetTokenModel = model('PasswordResetToken', passwordResetTokenSchema);
