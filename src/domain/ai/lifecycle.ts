// src/domain/ai/lifecycle.ts
// Pure AI Job lifecycle state machine (Req 12.20, 12.22, 21.8; Property 16)

import type { AiJobStatus, SnapshotStatus } from './types';

export interface JobKey {
  targetType: string;
  targetId: string;
  jobType: string;
  promptVersion: string;
}

export interface JobState {
  key: JobKey;
  status: AiJobStatus;
  retryCount: number;
  lastAttemptAt?: number;
  nextAttemptAt: number;
  errorSummary?: string;
  snapshotStatus: SnapshotStatus;
}

export type AttemptOutcome =
  | { success: true }
  | { success: false; category: 'unreachable' | 'rate_limited' | 'bad_output' | 'auth' | 'other' };

export class JobLifecycleManager {
  private jobs = new Map<string, JobState>();
  private readySnapshots = new Set<string>();

  private keyToString(key: JobKey): string {
    return `${key.targetType}:${key.targetId}:${key.jobType}:${key.promptVersion}`;
  }

  private snapshotKey(key: JobKey): string {
    return `${key.targetType}:${key.targetId}:${key.promptVersion}`;
  }

  hasReadySnapshot(key: JobKey): boolean {
    return this.readySnapshots.has(this.snapshotKey(key));
  }

  markSnapshotReady(key: JobKey): void {
    this.readySnapshots.add(this.snapshotKey(key));
    const k = this.keyToString(key);
    const existing = this.jobs.get(k);
    if (existing) {
      existing.status = 'ready';
      existing.snapshotStatus = 'ready';
    }
  }

  enqueue(key: JobKey, nowMs: number): { enqueued: boolean; job: JobState } {
    const k = this.keyToString(key);

    // If ready snapshot exists, skip enqueue
    if (this.hasReadySnapshot(key)) {
      const existing = this.jobs.get(k) ?? {
        key,
        status: 'ready' as const,
        retryCount: 0,
        nextAttemptAt: nowMs,
        snapshotStatus: 'ready' as const,
      };
      return { enqueued: false, job: existing };
    }

    const existing = this.jobs.get(k);
    if (existing) {
      // Idempotency: duplicate enqueue does nothing
      return { enqueued: false, job: existing };
    }

    const newJob: JobState = {
      key,
      status: 'queued',
      retryCount: 0,
      nextAttemptAt: nowMs,
      snapshotStatus: 'pending',
    };
    this.jobs.set(k, newJob);
    return { enqueued: true, job: newJob };
  }

  attempt(key: JobKey, nowMs: number, outcome: AttemptOutcome): {
    allowed: boolean;
    reason?: string;
    job?: JobState;
  } {
    const k = this.keyToString(key);
    const job = this.jobs.get(k);
    if (!job) {
      return { allowed: false, reason: 'job_not_found' };
    }

    if (job.status === 'ready' || job.status === 'failed') {
      return { allowed: false, reason: `job_already_terminal_${job.status}`, job };
    }

    // Enforce 60-second backoff between attempts
    if (job.lastAttemptAt !== undefined && nowMs < job.lastAttemptAt + 60_000) {
      return { allowed: false, reason: 'backoff_violation_min_60s', job };
    }

    job.lastAttemptAt = nowMs;

    if (outcome.success) {
      job.status = 'ready';
      job.snapshotStatus = 'ready';
      this.markSnapshotReady(key);
      return { allowed: true, job };
    }

    // Attempt failed
    if (job.retryCount < 3) {
      job.status = 'awaiting_retry';
      job.retryCount++;
      job.nextAttemptAt = nowMs + 60_000;
      job.errorSummary = outcome.category;
      job.snapshotStatus = 'pending';
    } else {
      // Reached 3 retries (total 4 attempts: initial + 3 retries) -> terminal failure
      job.status = 'failed';
      job.retryCount = 4;
      job.errorSummary = outcome.category;
      job.snapshotStatus = 'failed';
    }

    return { allowed: true, job };
  }

  getJob(key: JobKey): JobState | undefined {
    return this.jobs.get(this.keyToString(key));
  }
}
