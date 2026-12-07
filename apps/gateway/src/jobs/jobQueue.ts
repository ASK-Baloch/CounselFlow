import { Types } from 'mongoose';
import { JobModel, type JobType } from '../models/index.js';

export interface ClaimedJob {
  id: Types.ObjectId;
  type: JobType;
  workspaceId: Types.ObjectId;
  documentId: Types.ObjectId;
  /** Includes the current attempt. */
  attempts: number;
  maxAttempts: number;
}

export type FailureOutcome = 'retry' | 'dead' | 'lost';

/** ADR-009: the queue behind which the `jobs` collection can be replaced without touching callers. */
export interface JobQueue {
  claim(workerId: string, types: readonly JobType[]): Promise<ClaimedJob | null>;
  /** Extends the lease; false if this worker no longer holds the job. */
  heartbeat(job: ClaimedJob, workerId: string): Promise<boolean>;
  complete(job: ClaimedJob, workerId: string): Promise<boolean>;
  fail(job: ClaimedJob, workerId: string, error: string): Promise<FailureOutcome>;
}

export interface MongoJobQueueConfig {
  leaseSeconds: number;
  backoffBaseSeconds: number;
  backoffMaxSeconds: number;
  /** ADR-009 retention after finishing: succeeded jobs, dead (dead-lettered) jobs. */
  succeededRetentionSeconds: number;
  deadRetentionSeconds: number;
}

const LAST_ERROR_MAX_LENGTH = 1000;

/**
 * ADR-009 retry wait after the n-th failed attempt: base × 2ⁿ, capped
 * (30 s × 2ⁿ, 10 min cap → 60 s, 120 s, 240 s).
 */
export function backoffSeconds(failedAttempts: number, config: MongoJobQueueConfig): number {
  return Math.min(config.backoffBaseSeconds * 2 ** failedAttempts, config.backoffMaxSeconds);
}

export class MongoJobQueue implements JobQueue {
  constructor(
    private readonly config: MongoJobQueueConfig,
    private readonly now: () => Date = () => new Date(),
  ) {}

  /**
   * One atomic findOneAndUpdate, so concurrent workers can never claim the same job: either a
   * queued job that is due, or a running job whose lease expired (its worker died).
   */
  async claim(workerId: string, types: readonly JobType[]): Promise<ClaimedJob | null> {
    const now = this.now();
    const job = await JobModel.findOneAndUpdate(
      {
        type: { $in: types },
        $or: [
          { status: 'queued', runAfter: { $lte: now } },
          { status: 'running', leaseExpiresAt: { $lte: now } },
        ],
      },
      {
        $set: { status: 'running', workerId, leaseExpiresAt: this.leaseFrom(now) },
        $inc: { attempts: 1 },
      },
      { sort: { runAfter: 1 }, returnDocument: 'after' },
    );
    if (!job) return null;
    return {
      id: job._id,
      type: job.type,
      workspaceId: job.workspaceId,
      documentId: job.documentId,
      attempts: job.attempts,
      maxAttempts: job.maxAttempts,
    };
  }

  async heartbeat(job: ClaimedJob, workerId: string): Promise<boolean> {
    const res = await JobModel.updateOne(this.heldBy(job, workerId), {
      $set: { leaseExpiresAt: this.leaseFrom(this.now()) },
    });
    return res.modifiedCount === 1;
  }

  async complete(job: ClaimedJob, workerId: string): Promise<boolean> {
    const now = this.now();
    const res = await JobModel.updateOne(this.heldBy(job, workerId), {
      $set: {
        status: 'succeeded',
        finishedAt: now,
        expireAt: this.after(now, this.config.succeededRetentionSeconds),
        leaseExpiresAt: null,
      },
    });
    return res.modifiedCount === 1;
  }

  async fail(job: ClaimedJob, workerId: string, error: string): Promise<FailureOutcome> {
    const now = this.now();
    const lastError = error.slice(0, LAST_ERROR_MAX_LENGTH);
    const dead = job.attempts >= job.maxAttempts;
    const update = dead
      ? {
          status: 'dead',
          finishedAt: now,
          expireAt: this.after(now, this.config.deadRetentionSeconds),
          leaseExpiresAt: null,
          lastError,
        }
      : {
          status: 'queued',
          leaseExpiresAt: null,
          workerId: null,
          lastError,
          runAfter: new Date(now.getTime() + backoffSeconds(job.attempts, this.config) * 1000),
        };
    const res = await JobModel.updateOne(this.heldBy(job, workerId), { $set: update });
    if (res.modifiedCount !== 1) return 'lost';
    return dead ? 'dead' : 'retry';
  }

  private heldBy(job: ClaimedJob, workerId: string) {
    return { _id: job.id, status: 'running' as const, workerId };
  }

  private leaseFrom(now: Date): Date {
    return this.after(now, this.config.leaseSeconds);
  }

  private after(now: Date, seconds: number): Date {
    return new Date(now.getTime() + seconds * 1000);
  }
}
