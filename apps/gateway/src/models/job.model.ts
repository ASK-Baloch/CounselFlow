import { Schema, model, type HydratedDocument, type InferSchemaType } from 'mongoose';

// ADR-009 / deviation C18: the 10th collection. `ingest` runs UC-06; `delete-document` runs the
// SRS-17 deletion (plan D7); `expire-upload` removes an upload that was never completed (C15).
export const JOB_TYPES = ['ingest', 'delete-document', 'expire-upload'] as const;
// `dead` is the dead-letter state: all attempts used (ADR-009).
export const JOB_STATUSES = ['queued', 'running', 'succeeded', 'dead'] as const;

export type JobType = (typeof JOB_TYPES)[number];
export type JobStatus = (typeof JOB_STATUSES)[number];

// ADR-009: 4 attempts in total (1 + UC-06's 3 retries).
export const DEFAULT_JOB_MAX_ATTEMPTS = 4;
const LAST_ERROR_MAX_LENGTH = 1000;

// Not workspace-scoped by the plugin: the worker claims jobs across all workspaces. Every job
// still carries its workspaceId, and the handlers use it to scope their own document queries.
const jobSchema = new Schema(
  {
    type: { type: String, enum: JOB_TYPES, required: true },
    workspaceId: { type: Schema.Types.ObjectId, ref: 'Workspace', required: true },
    documentId: { type: Schema.Types.ObjectId, ref: 'Document', required: true },
    status: { type: String, enum: JOB_STATUSES, required: true, default: 'queued' },
    attempts: { type: Number, required: true, default: 0, min: 0 },
    maxAttempts: { type: Number, required: true, default: DEFAULT_JOB_MAX_ATTEMPTS, min: 1 },
    // Earliest time the job may be claimed (backoff and delayed jobs).
    runAfter: { type: Date, required: true, default: () => new Date() },
    // Set while running; a lease that has expired means the worker died and the job is reclaimable.
    leaseExpiresAt: { type: Date, default: null },
    workerId: { type: String, default: null },
    // Error message only (never document contents or secrets, CLAUDE.md §6).
    lastError: { type: String, default: null, maxlength: LAST_ERROR_MAX_LENGTH },
    finishedAt: { type: Date, default: null },
    // ADR-009 retention: set when the job finishes (succeeded + 7 days, dead + 30 days); the TTL
    // index below removes the job then. Null while queued or running, so live jobs never expire.
    expireAt: { type: Date, default: null },
  },
  { collection: 'jobs', timestamps: true },
);

// The two claim paths (ADR-009): queued work that is due, and running work whose lease expired.
jobSchema.index({ status: 1, runAfter: 1 });
jobSchema.index({ status: 1, leaseExpiresAt: 1 });
// Finding a document's jobs (reprocess, delete, cleanup).
jobSchema.index({ documentId: 1 });
// TTL: MongoDB deletes the job once expireAt has passed (ADR-009 retention).
jobSchema.index({ expireAt: 1 }, { expireAfterSeconds: 0 });

export type Job = InferSchemaType<typeof jobSchema>;
export type JobDocument = HydratedDocument<Job>;
export const JobModel = model('Job', jobSchema);
