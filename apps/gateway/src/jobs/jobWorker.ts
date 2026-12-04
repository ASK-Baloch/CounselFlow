import { randomUUID } from 'node:crypto';
import { hostname } from 'node:os';
import type { Logger } from 'pino';
import type { JobType } from '../models/index.js';
import type { ClaimedJob, JobQueue } from './jobQueue.js';

export interface JobHandler {
  run(job: ClaimedJob): Promise<void>;
  /** Called once when the job is dead-lettered (e.g. to mark the document failed, UC-06). */
  onDead?(job: ClaimedJob, error: string): Promise<void>;
}

export type JobHandlers = Partial<Record<JobType, JobHandler>>;

export interface JobWorkerConfig {
  pollIntervalMs: number;
  heartbeatIntervalMs: number;
}

function errorMessage(err: unknown): string {
  return err instanceof Error ? `${err.name}: ${err.message}` : String(err);
}

/**
 * ADR-009: claims one job at a time and runs its handler. Only job types with a registered
 * handler are claimed, so a worker never takes work it cannot do.
 */
export class JobWorker {
  readonly workerId = `${hostname()}:${process.pid}:${randomUUID().slice(0, 8)}`;
  private stopping = false;
  private loop: Promise<void> | null = null;

  constructor(
    private readonly queue: JobQueue,
    private readonly handlers: JobHandlers,
    private readonly config: JobWorkerConfig,
    private readonly logger: Logger,
  ) {}

  private get types(): JobType[] {
    return Object.keys(this.handlers) as JobType[];
  }

  /** Claims and runs at most one job; returns whether one was found. */
  async runOnce(): Promise<boolean> {
    const job = await this.queue.claim(this.workerId, this.types);
    if (!job) return false;
    const handler = this.handlers[job.type];
    const log = this.logger.child({
      jobId: job.id.toString(),
      type: job.type,
      documentId: job.documentId.toString(),
      attempt: job.attempts,
    });

    // A lease that expired during the final attempt (worker crash) is not run again.
    if (!handler || job.attempts > job.maxAttempts) {
      await this.handleFailure(job, handler, 'Lease expired after the final attempt', log);
      return true;
    }

    const heartbeat = setInterval(() => {
      this.queue.heartbeat(job, this.workerId).then(
        (held) => {
          if (!held) log.warn('Job lease lost');
        },
        (err: unknown) => log.error({ err: errorMessage(err) }, 'Heartbeat failed'),
      );
    }, this.config.heartbeatIntervalMs);
    try {
      await handler.run(job);
      await this.queue.complete(job, this.workerId);
      log.info('Job succeeded');
    } catch (err) {
      await this.handleFailure(job, handler, errorMessage(err), log);
    } finally {
      clearInterval(heartbeat);
    }
    return true;
  }

  start(): void {
    if (this.loop) return;
    this.logger.info({ workerId: this.workerId, types: this.types }, 'Worker started');
    this.loop = this.run();
  }

  /** Finishes the job in progress, then stops polling. */
  async stop(): Promise<void> {
    this.stopping = true;
    await this.loop;
  }

  private async run(): Promise<void> {
    while (!this.stopping) {
      let found = false;
      try {
        found = await this.runOnce();
      } catch (err) {
        this.logger.error({ err: errorMessage(err) }, 'Worker loop error');
      }
      // Busy queue: take the next job straight away; idle: poll again later (ADR-009, 2 s).
      if (!found && !this.stopping) {
        await new Promise((resolve) => setTimeout(resolve, this.config.pollIntervalMs));
      }
    }
  }

  private async handleFailure(
    job: ClaimedJob,
    handler: JobHandler | undefined,
    error: string,
    log: Logger,
  ): Promise<void> {
    const outcome = await this.queue.fail(job, this.workerId, error);
    log.warn({ outcome, error }, 'Job failed');
    if (outcome === 'dead' && handler?.onDead) await handler.onDead(job, error);
  }
}
