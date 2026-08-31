import { ConfigService } from "@app/core/config/config.service";
import type { PlatformConfig } from "@app/core/config/config.types";
import {
  type DatabaseError,
  IdempotencyConflictError,
  InvalidRequestError,
  JobNotCancellableError,
  JobNotFoundError,
  QueueFullError,
} from "@app/core/errors/error.types";
import { resultPath, resultUrl } from "@app/core/http/http-url.helpers";
import { ServiceTag } from "@app/core/runtime/service.constants";
import { RateLimiter } from "@app/core/security/rate-limit.service";
import { InputRepository } from "@app/infrastructure/database/repository/input-repository.service";
import { JobRepository } from "@app/infrastructure/database/repository/job-repository.service";
import { isDeliverable } from "@app/infrastructure/notifier/notifier-target.helpers";
import {
  AdmissionKind,
  JobAdmission,
  JobMessage,
  JobPublicErrorCode,
  JobSchemaLimits,
  JobStatus,
} from "@app/modules/jobs/job.constants";
import { createQueuedJob } from "@app/modules/jobs/job.factory";
import { validateJobLimits } from "@app/modules/jobs/job.helpers";
import type {
  JobRepositoryShape,
  JobServiceDependencies,
  JobServiceError,
  JobServiceShape,
} from "@app/modules/jobs/job.interface";
import type {
  Admission,
  IdempotentRequest,
  Job,
  JobCreateRequest,
  JobProgress,
  JobResponse,
  JobResult,
} from "@app/modules/jobs/job.types";
import { referencedImageIds } from "@app/modules/jobs/job.utils";
import { validateImages } from "@app/modules/jobs/job-image.helpers";
import { validateSelections } from "@app/modules/jobs/job-selection.helpers";
import { ModelService } from "@app/modules/models/model.service";
import type { ModelView } from "@app/modules/models/model.types";
import { Duration, Effect, Option, Predicate } from "effect";

/**
 * Reads the sampling progress a job carries, when it carries one.
 *
 * A job that has not been sampled yet has no total, and a total of zero means
 * the engine has not reached the sampling stage: neither is progress, so both
 * read as absent rather than as zero percent.
 *
 * @param {Job} job - Durable job.
 * @returns {JobProgress | null} Public progress, or null when unknown.
 */
const toJobProgress = (job: Job): JobProgress | null =>
  Option.match(Option.fromNullable(job.progressSteps), {
    onNone: (): JobProgress | null => null,
    onSome: (total: number): JobProgress | null =>
      total > 0 ? { completed: job.progressStep ?? 0, total } : null,
  });

/**
 * Converts a domain job plus result metadata into the stable public response.
 *
 * @param {Job} job - Durable job.
 * @param {readonly JobResult[]} results - Persisted result metadata.
 * @returns {JobResponse} Public API representation.
 */
const toJobResponse = (
  job: Job,
  results: readonly JobResult[],
): JobResponse => {
  const succeeded: boolean = job.status === JobStatus.succeeded;
  return {
    cancelRequested: job.cancelRequested,
    createdAt: job.createdAt,
    error:
      job.status === JobStatus.failed
        ? {
            code: JobPublicErrorCode.generationFailed,
            message: JobMessage.generationFailed,
          }
        : null,
    id: job.id,
    progress: toJobProgress(job),
    request: job.request,
    resultUrls: succeeded
      ? results.map((result: JobResult): string =>
          resultUrl(job.id, result.index),
        )
      : [],
    startedAt: job.startedAt ?? null,
    status: job.status,
    updatedAt: job.updatedAt,
  };
};

/**
 * Resolves a required job or fails with an explicit not-found error.
 *
 * @param {JobRepositoryShape} repository - Persistence adapter.
 * @param {string} id - Job identifier.
 * @returns {Effect.Effect<Job, DatabaseError | JobNotFoundError>} Existing job.
 */
const requireJob = (
  repository: JobRepositoryShape,
  id: string,
): Effect.Effect<Job, DatabaseError | JobNotFoundError> =>
  repository
    .getById(id)
    .pipe(
      Effect.flatMap(
        (
          jobOption: Option.Option<Job>,
        ): Effect.Effect<Job, JobNotFoundError> =>
          Option.isNone(jobOption)
            ? Effect.fail(new JobNotFoundError({ id }))
            : Effect.succeed(jobOption.value),
      ),
    );

/**
 * Reads one job and its result metadata.
 *
 * @param {JobRepositoryShape} repository - Persistence adapter.
 * @param {string} id - Job identifier.
 * @returns {Effect.Effect<JobResponse, JobServiceError>} Public job response.
 */
const getJobResponse = (
  repository: JobRepositoryShape,
  id: string,
): Effect.Effect<JobResponse, JobServiceError> =>
  Effect.gen(function* getJobResponseEffect() {
    const job: Job = yield* requireJob(repository, id);
    const results: readonly JobResult[] = yield* repository.listResults(id);
    return toJobResponse(job, results);
  });

/**
 * Cancels a queued job or requests remote cancellation for a running job.
 *
 * Idempotent: cancelling twice answers the same thing as cancelling once and
 * cancels once. A second DELETE used to fail with "already terminal", which is
 * the wrong answer to "make sure this job is not running" -- and a caller
 * retrying a request whose response it never saw is exactly who asks that.
 *
 * A job that ended some other way is still refused. `succeeded` and `failed`
 * are not "cancelled arrived late": the work ran, and reporting it cancelled
 * would tell the caller their credit came back when it did not.
 *
 * @param {JobRepositoryShape} repository - Persistence adapter.
 * @param {string} id - Job identifier.
 * @returns {Effect.Effect<JobResponse, JobServiceError>} Updated job response.
 */
const cancelJob = (
  repository: JobRepositoryShape,
  id: string,
): Effect.Effect<JobResponse, JobServiceError> =>
  Effect.gen(function* cancelJobEffect() {
    const cancelledOption: Option.Option<Job> =
      yield* repository.requestCancellation(id);
    if (Option.isSome(cancelledOption)) {
      return toJobResponse(cancelledOption.value, []);
    }
    const current: Job = yield* requireJob(repository, id);
    if (current.status === JobStatus.cancelled || current.cancelRequested) {
      return toJobResponse(current, []);
    }
    return yield* Effect.fail(
      new JobNotCancellableError({
        id: current.id,
        message: `${JobMessage.alreadyTerminal}: ${current.id}`,
      }),
    );
  });

/**
 * Reads one result descriptor only after the parent job is durably successful.
 *
 * @param {JobRepositoryShape} repository - Persistence adapter.
 * @param {string} id - Job identifier.
 * @param {number} index - Result index.
 * @returns {Effect.Effect<JobResult, DatabaseError | JobNotFoundError>} Result metadata.
 */
const getJobResult = (
  repository: JobRepositoryShape,
  id: string,
  index: number,
): Effect.Effect<JobResult, DatabaseError | JobNotFoundError> =>
  requireJob(repository, id).pipe(
    Effect.flatMap(
      (
        job: Job,
      ): Effect.Effect<
        Option.Option<JobResult>,
        DatabaseError | JobNotFoundError
      > =>
        job.status === JobStatus.succeeded
          ? repository.getResult(id, index)
          : Effect.fail(new JobNotFoundError({ id: resultPath(id, index) })),
    ),
    Effect.flatMap(
      (
        resultOption: Option.Option<JobResult>,
      ): Effect.Effect<JobResult, JobNotFoundError> =>
        Option.isNone(resultOption)
          ? Effect.fail(new JobNotFoundError({ id: resultPath(id, index) }))
          : Effect.succeed(resultOption.value),
    ),
  );

/**
 * Refuses a callback this deployment could never sign.
 *
 * Refused rather than accepted-and-ignored. A caller that asks to be told and
 * is silently never told cannot distinguish that from a job still running, and
 * will wait forever; told now, they can poll instead.
 *
 * @param {JobServiceDependencies} dependencies - Resolved service dependencies.
 * @param {JobCreateRequest} request - Decoded submission.
 * @returns {Effect.Effect<void, InvalidRequestError>} Validation effect.
 */
const validateCallback = (
  dependencies: JobServiceDependencies,
  request: JobCreateRequest,
): Effect.Effect<void, InvalidRequestError> => {
  const callbackUrl: string | undefined = request.callbackUrl;
  if (Predicate.isNullable(callbackUrl)) return Effect.void;
  if (dependencies.config.callbacks.secret.length === 0) {
    return Effect.fail(
      new InvalidRequestError({ message: JobMessage.callbackUnavailable }),
    );
  }
  // Checked here so the caller learns their URL is refused while they are
  // still holding the connection. It is checked again before each delivery,
  // because a name that resolves publicly now can resolve to loopback later
  // and only the later check actually protects anything.
  return isDeliverable(callbackUrl, dependencies.config.callbacks).pipe(
    Effect.flatMap(
      (allowed: boolean): Effect.Effect<void, InvalidRequestError> =>
        allowed
          ? Effect.void
          : Effect.fail(
              new InvalidRequestError({ message: JobMessage.callbackRefused }),
            ),
    ),
  );
};

/**
 * Refuses an idempotency key longer than the ledger should ever store.
 *
 * The key is the caller's to choose and it becomes half a primary key, so its
 * length is the platform's to bound. Left open, one header would decide how
 * much a row costs.
 *
 * @param {IdempotentRequest | undefined} idempotency - The caller's claim.
 * @returns {Effect.Effect<void, InvalidRequestError>} Validation effect.
 */
const validateIdempotencyKey = (
  idempotency: IdempotentRequest | undefined,
): Effect.Effect<void, InvalidRequestError> =>
  Predicate.isNullable(idempotency) ||
  idempotency.key.length <= JobSchemaLimits.idempotencyKeyMax
    ? Effect.void
    : Effect.fail(
        new InvalidRequestError({ message: JobMessage.idempotencyKeyTooLong }),
      );

/**
 * Applies every admission check a request has to pass before it is queued.
 *
 * @param {JobServiceDependencies} dependencies - Resolved service dependencies.
 * @param {JobCreateRequest} request - Request decoded by the transport boundary.
 * @returns {Effect.Effect<void, JobServiceError>} Validation effect.
 */
const validateJobRequest = (
  dependencies: JobServiceDependencies,
  request: JobCreateRequest,
): Effect.Effect<void, JobServiceError> =>
  validateCallback(dependencies, request).pipe(
    Effect.zipRight(validateJobLimits(request, dependencies.config)),
    Effect.zipRight(dependencies.models.list()),
    Effect.flatMap(
      (models: readonly ModelView[]): Effect.Effect<void, JobServiceError> =>
        Option.match(
          Option.fromNullable(
            models.find(
              (model: ModelView): boolean => model.id === request.model,
            ),
          ),
          {
            onNone: (): Effect.Effect<void, JobServiceError> => Effect.void,
            onSome: (model: ModelView): Effect.Effect<void, JobServiceError> =>
              validateSelections(request, model),
          },
        ),
    ),
    Effect.zipRight(validateImages(dependencies.inputs, request)),
    Effect.asVoid,
  );

/**
 * Records the queue rejection a caller can retry, with a bounded delay.
 *
 * @param {PlatformConfig} config - Runtime queue configuration.
 * @returns {QueueFullError} Rejection carrying its retry delay.
 */
const queueFull = (config: PlatformConfig): QueueFullError =>
  new QueueFullError({
    message: JobMessage.queueFull,
    retryAfterSeconds: Math.max(
      JobAdmission.minimumRetryAfterSeconds,
      Math.ceil(
        Duration.toSeconds(Duration.millis(config.queue.pollIntervalMs)),
      ),
    ),
  });

/**
 * Decodes, validates, rate-limits and durably admits one generation request.
 *
 * The images a job references are linked to it as soon as it is admitted, so
 * retention keeps them for as long as the job may still need them and the
 * dispatcher can find them without re-reading the request.
 *
 * @param {JobServiceDependencies} dependencies - Resolved service dependencies.
 * @param {JobCreateRequest} request - Request decoded by the transport boundary.
 * @param {string} clientKey - Rate-limit key.
 * @param {IdempotentRequest | undefined} idempotency - The caller's retry key
 *   and request hash, when they supplied one.
 * @returns {Effect.Effect<JobResponse, JobServiceError>} Accepted job response.
 */
const submitJob = (
  dependencies: JobServiceDependencies,
  request: JobCreateRequest,
  clientKey: string,
  idempotency?: IdempotentRequest,
): Effect.Effect<JobResponse, JobServiceError> =>
  Effect.gen(function* submitJobEffect() {
    yield* dependencies.rateLimiter.consume(clientKey);
    yield* validateIdempotencyKey(idempotency);
    yield* validateJobRequest(dependencies, request);
    const job: Job = yield* createQueuedJob(request);
    // Linked before the job exists, not after: the reverse order would let a
    // crash in between queue a job whose images resolve to nothing, and it
    // would be sampled without them. A link the queue then refuses is instead
    // an unreferenced row, which retention removes with the image it names.
    yield* dependencies.inputs.linkJob(job.id, referencedImageIds(request));
    const admission: Admission =
      yield* dependencies.repository.createIfCapacity(
        job,
        dependencies.config.queue.maxQueuedJobs,
        idempotency,
      );
    if (admission.kind === AdmissionKind.conflicted) {
      return yield* Effect.fail(
        new IdempotencyConflictError({
          key: idempotency?.key ?? "",
          message: JobMessage.idempotencyConflict,
        }),
      );
    }
    if (admission.kind === AdmissionKind.full) {
      return yield* Effect.fail(queueFull(dependencies.config));
    }
    if (admission.kind === AdmissionKind.replayed) {
      // The first submission's job as it stands now, read rather than
      // reconstructed: by the time a retry lands it may already be running or
      // finished, and answering with a fresh `queued` would tell the caller
      // something that stopped being true.
      return yield* getJobResponse(dependencies.repository, admission.jobId);
    }
    return toJobResponse(job, []);
  });

/**
 * Builds the job application service from explicit Effect dependencies.
 *
 * @param {JobServiceDependencies} dependencies - Resolved service dependencies.
 * @returns {JobServiceShape} Application service implementation.
 */
const createJobService = (
  dependencies: JobServiceDependencies,
): JobServiceShape => ({
  cancel: (id: string): Effect.Effect<JobResponse, JobServiceError> =>
    cancelJob(dependencies.repository, id),
  get: (id: string): Effect.Effect<JobResponse, JobServiceError> =>
    getJobResponse(dependencies.repository, id),
  getResult: (
    id: string,
    index: number,
  ): Effect.Effect<JobResult, DatabaseError | JobNotFoundError> =>
    getJobResult(dependencies.repository, id, index),
  submit: (
    request: JobCreateRequest,
    clientKey: string,
    idempotency?: IdempotentRequest,
  ): Effect.Effect<JobResponse, JobServiceError> =>
    submitJob(dependencies, request, clientKey, idempotency),
});

/** Public job use cases shared by every HTTP adapter. */
class JobService extends Effect.Service<JobService>()(ServiceTag.jobService, {
  effect: Effect.gen(function* jobServiceEffect() {
    const dependencies: JobServiceDependencies = {
      config: yield* ConfigService,
      inputs: yield* InputRepository,
      models: yield* ModelService,
      rateLimiter: yield* RateLimiter,
      repository: yield* JobRepository,
    };
    return createJobService(dependencies);
  }),
}) {}

export {
  cancelJob,
  createJobService,
  getJobResponse,
  getJobResult,
  JobService,
  queueFull,
  requireJob,
  submitJob,
  toJobProgress,
  toJobResponse,
  validateIdempotencyKey,
  validateJobRequest,
};
