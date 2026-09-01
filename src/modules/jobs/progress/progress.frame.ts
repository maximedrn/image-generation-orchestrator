import { JobStatus } from "@app/modules/jobs/job.constants";
import type {
  Job,
  JobProgress,
  JobStatusValue,
} from "@app/modules/jobs/job.types";
import {
  InitialSubscriberSequence,
  ProgressEventIdSeparator,
  ProgressEventType,
} from "@app/modules/jobs/progress/progress.constants";
import type {
  ProgressEventTypeValue,
  ProgressFrame,
} from "@app/modules/jobs/progress/progress.types";
import { Option } from "effect";

/**
 * The frame type each durable status maps to before sampling is considered.
 *
 * Queued maps to `started`, which matters more than it looks. A job queued for
 * the first time is silent -- it sits at the sequence a subscriber starts from
 * -- but a job the dispatcher put *back* in the queue to retry has a sequence
 * above zero and does reach the wire, and `started` is the honest word for it:
 * the consumer's vocabulary has five words and none of them is "waiting", so
 * the alternative would be inventing a sixth that no client reads. Observed
 * against a real deployment, where an unreachable engine produced exactly this
 * -- two `started` frames and then `failed`.
 *
 * The mapping is total so a new status cannot be added without deciding what
 * it is called.
 */
const StatusEventType: Readonly<
  Record<JobStatusValue, ProgressEventTypeValue>
> = {
  [JobStatus.cancelled]: ProgressEventType.cancelled,
  [JobStatus.failed]: ProgressEventType.failed,
  [JobStatus.queued]: ProgressEventType.started,
  [JobStatus.running]: ProgressEventType.started,
  [JobStatus.succeeded]: ProgressEventType.succeeded,
};

/** Frame types after which nothing further can arrive on the socket. */
const TerminalProgressEvents: readonly ProgressEventTypeValue[] = [
  ProgressEventType.cancelled,
  ProgressEventType.failed,
  ProgressEventType.succeeded,
];

/**
 * Reads the sampling counts, when the job has reported any to divide by.
 *
 * A denominator of zero is treated as no sampling rather than as a division
 * waiting to happen, so both the frame type and the counts are decided from
 * one answer instead of from the same condition written twice.
 *
 * @param {Job} job - Durable job as stored.
 * @returns {Option.Option<JobProgress>} Counts, when they mean something.
 */
const samplingOf = (job: Job): Option.Option<JobProgress> =>
  Option.fromNullable(job.progressSteps).pipe(
    Option.filter((total: number): boolean => total > 0),
    Option.map(
      (total: number): JobProgress => ({
        completed: job.progressStep ?? 0,
        total,
      }),
    ),
  );

/**
 * Names what one job's current state is, in the consumer's vocabulary.
 *
 * @param {Job} job - Durable job as stored.
 * @returns {ProgressEventTypeValue} Frame type describing the job.
 */
const progressEventType = (job: Job): ProgressEventTypeValue =>
  job.status === JobStatus.running && Option.isSome(samplingOf(job))
    ? ProgressEventType.progress
    : StatusEventType[job.status];

/**
 * Copies the sampling counts onto a frame, and only when they mean something.
 *
 * @param {Job} job - Durable job as stored.
 * @returns {Partial<ProgressFrame>} Empty object, or both counts together.
 */
const samplingCounts = (job: Job): Partial<ProgressFrame> =>
  Option.match(samplingOf(job), {
    onNone: (): Partial<ProgressFrame> => ({}),
    onSome: (progress: JobProgress): Partial<ProgressFrame> => progress,
  });

/**
 * Whether a frame is the last one its job can produce.
 *
 * @param {ProgressFrame} frame - Frame about to be sent.
 * @returns {boolean} Whether the socket should close after it.
 */
const isTerminalFrame = (frame: ProgressFrame): boolean =>
  TerminalProgressEvents.includes(frame.type);

/**
 * Builds the frame describing a job right now, when there is one to build.
 *
 * A job still sitting at the sequence a subscriber starts from produces
 * nothing. That is not a special case for queued jobs so much as the same rule
 * the subscriber applies, applied once here so the platform never sends a
 * frame it knows will be discarded.
 *
 * @param {Job} job - Durable job as stored.
 * @returns {Option.Option<ProgressFrame>} The frame, when the job owes one.
 */
const toProgressFrame = (job: Job): Option.Option<ProgressFrame> =>
  job.progressSequence <= InitialSubscriberSequence
    ? Option.none()
    : Option.some({
        ...samplingCounts(job),
        eventId: `${job.id}${ProgressEventIdSeparator}${job.progressSequence}`,
        jobId: job.id,
        occurredAt: job.updatedAt,
        sequence: job.progressSequence,
        type: progressEventType(job),
      });

export {
  isTerminalFrame,
  progressEventType,
  StatusEventType,
  samplingCounts,
  samplingOf,
  TerminalProgressEvents,
  toProgressFrame,
};
