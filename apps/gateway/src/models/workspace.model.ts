import { Schema, model, type HydratedDocument, type InferSchemaType } from 'mongoose';

export const DEFAULT_SUBSCRIPTION_TIER = 'free';
const FIRM_NAME_MAX_LENGTH = 200;

// Chapter 3 Figure 3.12 (workspaces). The workspace's _id is its Workspace ID.
const workspaceSchema = new Schema(
  {
    firmName: { type: String, required: true, trim: true, maxlength: FIRM_NAME_MAX_LENGTH },
    subscriptionTier: { type: String, required: true, default: DEFAULT_SUBSCRIPTION_TIER },
    isActive: { type: Boolean, required: true, default: true },
  },
  { collection: 'workspaces', timestamps: true },
);

export type Workspace = InferSchemaType<typeof workspaceSchema>;
export type WorkspaceDocument = HydratedDocument<Workspace>;
export const WorkspaceModel = model('Workspace', workspaceSchema);
