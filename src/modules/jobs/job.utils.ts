import {
  JobDefault,
  JobMode,
  JobStatus,
} from "@app/modules/jobs/job.constants";
import type {
  JobControlNetSelection,
  JobCreateRequest,
  JobHires,
  JobImageReference,
  JobModeValue,
  JobStatusValue,
} from "@app/modules/jobs/job.types";
import { Option } from "effect";

/** Allowed state transitions for durable jobs. */
const JobTransitions: Readonly<
  Record<JobStatusValue, readonly JobStatusValue[]>
> = {
  [JobStatus.cancelled]: [],
  [JobStatus.failed]: [],
  [JobStatus.queued]: [JobStatus.cancelled, JobStatus.running],
  [JobStatus.running]: [
    JobStatus.cancelled,
    JobStatus.failed,
    JobStatus.queued,
    JobStatus.succeeded,
  ],
  [JobStatus.succeeded]: [],
};

/**
 * Whether a status is one a job never leaves.
 *
 * Derived from the transition table rather than listed again: a status with
 * nowhere to go is exactly what terminal means, and a second list would be one
 * more place to forget when a status is added.
 *
 * @param {JobStatusValue} status - Status to classify.
 * @returns {boolean} Whether the job is finished.
 */
const isTerminalJobStatus = (status: JobStatusValue): boolean =>
  JobTransitions[status].length === 0;

/**
 * Reads the conditioning mode of a request, absent meaning text-to-image.
 *
 * @param {JobCreateRequest} request - Fully decoded request.
 * @returns {JobModeValue} Mode the request is conditioned on.
 */
const jobMode = (request: JobCreateRequest): JobModeValue =>
  request.mode ?? JobMode.textToImage;

/**
 * Reads the resolution multiplier of a hires pass, defaulted by the platform.
 *
 * @param {JobHires} hires - Requested hires pass.
 * @returns {number} Multiplier applied to both dimensions.
 */
const hiresScale = (hires: JobHires): number =>
  hires.scale ?? JobDefault.hiresScale;

/**
 * Computes the sampling cost of the optional hires pass.
 *
 * A hires pass samples again at the upscaled resolution, so ignoring it would
 * let a job whose real work is several times the limit pass admission.
 *
 * @param {JobCreateRequest} request - Fully decoded request.
 * @returns {number} Cost of the second pass, zero when there is none.
 */
const computeHiresCost = (request: JobCreateRequest): number =>
  Option.match(Option.fromNullable(request.hires), {
    onNone: (): number => 0,
    onSome: (hires: JobHires): number => {
      const scale: number = hiresScale(hires);
      // The engine reuses the base step count when the pass declares none.
      const steps: number = hires.steps ?? request.steps;
      return (
        request.width * scale * (request.height * scale) * steps * request.count
      );
    },
  });

/**
 * Computes the deterministic admission cost of a request.
 *
 * @param {JobCreateRequest} request - Fully decoded request.
 * @returns {number} Sampling cost of the base pass plus any hires pass.
 */
const computeJobCost = (request: JobCreateRequest): number =>
  request.width * request.height * request.steps * request.count +
  computeHiresCost(request);

/**
 * Collects every uploaded image a request references, in a stable order.
 *
 * @param {JobCreateRequest} request - Fully decoded request.
 * @returns {readonly string[]} Referenced image identifiers, without duplicates.
 */
const referencedImageIds = (request: JobCreateRequest): readonly string[] => {
  const conditioning: readonly (JobImageReference | undefined)[] = [
    request.mode === JobMode.imageToImage || request.mode === JobMode.inpaint
      ? request.image
      : undefined,
    request.mode === JobMode.inpaint ? request.mask : undefined,
    request.controlNet?.image,
    ...(request.controlNets ?? []).map(
      (control: JobControlNetSelection): JobImageReference => control.image,
    ),
    request.ipAdapter?.image,
    ...(request.referenceImages ?? []),
  ];
  return [
    ...new Set<string>(
      conditioning.flatMap(
        (reference: JobImageReference | undefined): string[] =>
          Option.match(Option.fromNullable(reference), {
            onNone: (): string[] => [],
            onSome: (present: JobImageReference): string[] => [present.imageId],
          }),
      ),
    ),
  ];
};

/**
 * Tests whether a state transition belongs to the explicit job state machine.
 *
 * @param {JobStatusValue} from - Current persisted status.
 * @param {JobStatusValue} to - Requested next status.
 * @returns {boolean} `true` only when the transition is permitted.
 */
const canTransitionJob = (from: JobStatusValue, to: JobStatusValue): boolean =>
  JobTransitions[from].includes(to);

export {
  canTransitionJob,
  computeHiresCost,
  computeJobCost,
  hiresScale,
  isTerminalJobStatus,
  JobTransitions,
  jobMode,
  referencedImageIds,
};
