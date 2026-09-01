import { describe, expect, test } from "bun:test";
import { JobStatus } from "@app/modules/jobs/job.constants";
import type { Job, JobStatusValue } from "@app/modules/jobs/job.types";
import { ProgressEventType } from "@app/modules/jobs/progress/progress.constants";
import {
  isTerminalFrame,
  toProgressFrame,
} from "@app/modules/jobs/progress/progress.frame";
import type { ProgressFrame } from "@app/modules/jobs/progress/progress.types";
import { createJobFixture } from "@test/fixtures/platform.fixture";
import { Option } from "effect";

/** Sampling counts a scenario gives one job, when it gives it any. */
interface Sampling {
  readonly progressStep?: number;
  readonly progressSteps?: number;
}

/**
 * Builds one stored job in an arbitrary state.
 *
 * @param {JobStatusValue} status - Durable status.
 * @param {number} progressSequence - Durable sequence.
 * @param {Sampling} sampling - Sampling counts, when the job has any.
 * @returns {Job} Job as the repository would return it.
 */
const jobAt = (
  status: JobStatusValue,
  progressSequence: number,
  sampling: Sampling = {},
): Job => ({
  ...createJobFixture("frame-job"),
  ...sampling,
  progressSequence,
  status,
});

/**
 * Builds the frame a job owes, failing the test when it owes none.
 *
 * @param {Job} job - Job as the repository would return it.
 * @returns {ProgressFrame} The frame the platform would send.
 */
const frameOf = (job: Job): ProgressFrame => {
  const frame: Option.Option<ProgressFrame> = toProgressFrame(job);
  if (Option.isNone(frame)) throw new Error("expected a frame");
  return frame.value;
};

describe("progress frames", (): void => {
  test("a job at the starting sequence owes nothing", (): void => {
    // Not a rule about queued jobs so much as the subscriber's own rule: a
    // frame at this sequence is one it is required to discard, so sending it
    // would be the platform generating traffic it knows is ignored.
    expect(Option.isNone(toProgressFrame(jobAt(JobStatus.queued, 0)))).toBe(
      true,
    );
    expect(Option.isNone(toProgressFrame(jobAt(JobStatus.running, 0)))).toBe(
      true,
    );
  });

  test("a running job without sampling has started, not progressed", (): void => {
    const frame: ProgressFrame = frameOf(jobAt(JobStatus.running, 1));
    expect(frame.type).toBe(ProgressEventType.started);
    // Absent rather than zero: there is no denominator, and `0 of 0` would be
    // a claim about the work rather than the absence of one.
    expect(frame.completed).toBeUndefined();
    expect(frame.total).toBeUndefined();
  });

  test("a running job with sampling carries both counts", (): void => {
    const frame: ProgressFrame = frameOf(
      jobAt(JobStatus.running, 4, { progressStep: 3, progressSteps: 12 }),
    );
    expect(frame.type).toBe(ProgressEventType.progress);
    expect(frame.completed).toBe(3);
    expect(frame.total).toBe(12);
  });

  test("a denominator of zero is no sampling at all", (): void => {
    const frame: ProgressFrame = frameOf(
      jobAt(JobStatus.running, 2, { progressStep: 0, progressSteps: 0 }),
    );
    expect(frame.type).toBe(ProgressEventType.started);
    expect(frame.total).toBeUndefined();
  });

  test("each terminal status keeps its own word", (): void => {
    expect(frameOf(jobAt(JobStatus.succeeded, 3)).type).toBe(
      ProgressEventType.succeeded,
    );
    expect(frameOf(jobAt(JobStatus.failed, 3)).type).toBe(
      ProgressEventType.failed,
    );
    expect(frameOf(jobAt(JobStatus.cancelled, 3)).type).toBe(
      ProgressEventType.cancelled,
    );
  });

  test("only the terminal words end the socket", (): void => {
    expect(isTerminalFrame(frameOf(jobAt(JobStatus.succeeded, 3)))).toBe(true);
    expect(isTerminalFrame(frameOf(jobAt(JobStatus.failed, 3)))).toBe(true);
    expect(isTerminalFrame(frameOf(jobAt(JobStatus.cancelled, 3)))).toBe(true);
    expect(isTerminalFrame(frameOf(jobAt(JobStatus.running, 3)))).toBe(false);
  });

  test("the same state has the same identity for every subscriber", (): void => {
    // Derived from the job and the sequence rather than minted per send, so a
    // subscriber that reconnects and is told again recognises the event it
    // already has instead of counting it twice.
    const job: Job = jobAt(JobStatus.running, 7);
    expect(frameOf(job).eventId).toBe(frameOf(job).eventId);
    expect(frameOf(job).eventId).toContain("frame-job");
    expect(frameOf(job).eventId).not.toBe(
      frameOf(jobAt(JobStatus.running, 8)).eventId,
    );
  });

  test("a failure before sampling is not a job that never started", (): void => {
    // Both report no completed steps. Only the sequence separates them, which
    // is why every transition advances it and not only a sampling step.
    const untouched: Option.Option<ProgressFrame> = toProgressFrame(
      jobAt(JobStatus.queued, 0),
    );
    const failedEarly: ProgressFrame = frameOf(jobAt(JobStatus.failed, 2));
    expect(Option.isNone(untouched)).toBe(true);
    expect(failedEarly.completed).toBeUndefined();
    expect(failedEarly.sequence).toBe(2);
  });
});
