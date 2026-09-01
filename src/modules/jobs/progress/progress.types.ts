import type { ProgressEventType } from "@app/modules/jobs/progress/progress.constants";

/** Frame type literal union. */
type ProgressEventTypeValue =
  (typeof ProgressEventType)[keyof typeof ProgressEventType];

/**
 * One frame of a job's progress, exactly as it goes on the wire.
 *
 * `sequence` is the ordering authority, not arrival: a reconnect replays the
 * current snapshot, so a frame that arrives later can describe an earlier
 * state, and a subscriber that trusted arrival would walk its progress bar
 * backwards.
 *
 * `eventId` is derived from the job and the sequence rather than minted per
 * send, so the same event has the same identity for every subscriber that
 * receives it, including one that reconnected and is being told again.
 *
 * The sampling counts are absent rather than zero when there are none. A job
 * that has started but not sampled has no denominator, and reporting `0 of 0`
 * would be a claim about the work rather than the absence of one.
 */
interface ProgressFrame {
  readonly completed?: number;
  readonly eventId: string;
  readonly jobId: string;
  readonly occurredAt: string;
  readonly sequence: number;
  readonly total?: number;
  readonly type: ProgressEventTypeValue;
}

export type { ProgressEventTypeValue, ProgressFrame };
