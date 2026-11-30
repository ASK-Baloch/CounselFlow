import { USER_ROLES, USER_STATUSES } from '@counselflow/shared';
import { Schema, model, type HydratedDocument, type InferSchemaType } from 'mongoose';
import { workspaceScopedPlugin } from '../db/workspaceScopedPlugin.js';

// SRS-06 and deviation C1: two roles, not Chapter 3's owner/attorney/paralegal.
// Defined once in the shared package so the API contract and the database cannot drift.
export type UserRole = (typeof USER_ROLES)[number];
export type UserStatus = (typeof USER_STATUSES)[number];

const FULL_NAME_MAX_LENGTH = 100;
// RFC 5321 caps a forward path (and so a usable address) at 254 characters.
const EMAIL_MAX_LENGTH = 254;

// Chapter 3 Figure 3.12 (users) plus deviation C12 / resolution C4 additions:
// failedLoginCount, lockedUntil, lastLoginAt and updatedAt.
const userSchema = new Schema(
  {
    workspaceId: { type: Schema.Types.ObjectId, ref: 'Workspace', required: true },
    fullName: { type: String, required: true, trim: true, maxlength: FULL_NAME_MAX_LENGTH },
    email: {
      type: String,
      required: true,
      trim: true,
      // Stored lowercased so the unique index also rejects case variants of the same address.
      lowercase: true,
      maxlength: EMAIL_MAX_LENGTH,
    },
    // Never returned by queries unless explicitly selected with `+passwordHash`.
    passwordHash: { type: String, required: true, select: false },
    role: { type: String, enum: USER_ROLES, required: true, default: 'standard' },
    status: { type: String, enum: USER_STATUSES, required: true, default: 'active' },
    failedLoginCount: { type: Number, required: true, default: 0, min: 0 },
    lockedUntil: { type: Date, default: null },
    lastLoginAt: { type: Date, default: null },
  },
  {
    collection: 'users',
    timestamps: true,
    toJSON: {
      // Defence in depth: even a document loaded with +passwordHash never serialises it.
      transform: (_doc, ret: Record<string, unknown>) => {
        delete ret.passwordHash;
        return ret;
      },
    },
  },
);

// Chapter 3 index summary: email (unique), workspaceId.
userSchema.index({ email: 1 }, { unique: true });
userSchema.index({ workspaceId: 1 });

// SRS §3.4: every query on users must filter by workspaceId (auth lookups excepted, C13).
userSchema.plugin(workspaceScopedPlugin);

export type User = InferSchemaType<typeof userSchema>;
export type UserDocument = HydratedDocument<User>;
export const UserModel = model('User', userSchema);
