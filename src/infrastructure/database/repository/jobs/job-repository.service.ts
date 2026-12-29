import { ConfigService } from "@app/core/config/config.service";
import type { PlatformConfig } from "@app/core/config/config.types";
import type { DatabaseError } from "@app/core/errors/error.types";
import { ServiceTag } from "@app/core/runtime/service.constants";
import { DatabaseService } from "@app/infrastructure/database/database.service";
import type {
  DatabaseServiceShape,
  PlatformDatabase,
} from "@app/infrastructure/database/database.types";
import { createJobIfCapacity } from "@app/infrastructure/database/repository/jobs/job-admission.helpers";
import {
  countQueuedJobs,
  getJobById,
  getJobResult,
  listJobResults,
  listRunningJobs,
  peekNextQueuedJob,
  pingJobRepository,
} from "@app/infrastructure/database/repository/jobs/job-repository-read.helpers";
import {
  bindRemoteJob,
  claimQueuedJob,
  recordJobProgress,
  renewJobLease,
  requestJobCancellation,
  saveJobResults,
  transitionJob,
} from "@app/infrastructure/database/repository/jobs/job-repository-write.helpers";
import type { JobRepositoryShape } from "@app/modules/jobs/job.interface";
import type {
  Admission,
  IdempotentRequest,
  Job,
  JobProgress,
  JobTransition,
} from "@app/modules/jobs/job.types";
import { publishJob } from "@app/modules/jobs/job-changes";
import { Effect, Option } from "effect";

/**
 * Emits the notification only after a successful durable state change.
 * @param {Option.Option<Job>} updated - Row returned by the write.
 * @return {Effect.Effect<void>} A local wake-up for interested consumers.
 */
const notifyChanged = (updated: Option.Option<Job>): Effect.Effect<void> =>
  Effect.sync((): void => {
    if (Option.isSome(updated)) publishJob(updated.value.id);
  });

/**
 * Builds the Drizzle implementation of the vendor-neutral repository port.
 *
 * @param {PlatformDatabase} database - Typed Drizzle database.
 * @param {string} publicBaseUrl - Address a callback receiver reaches results at.
 * @returns {JobRepositoryShape} Fully effectful repository implementation.
 */
const createJobRepository = (
  database: PlatformDatabase,
  publicBaseUrl: string,
): JobRepositoryShape => ({
  bindRemote: bindRemoteJob.bind(undefined, database),
  /**
   * Reserves a queued job and wakes observers after commit.
   * @param {string} id - Durable job identifier.
   * @param {string} leaseUntil - UTC lease deadline.
   * @param {number} maxRunningJobs - Total running capacity.
   * @return {Effect.Effect<Option.Option<Job>, DatabaseError>} Claimed job.
   */
  claim: (
    id: string,
    leaseUntil: string,
    maxRunningJobs: number,
  ): Effect.Effect<Option.Option<Job>, DatabaseError> =>
    claimQueuedJob(database, id, leaseUntil, maxRunningJobs).pipe(
      Effect.tap(notifyChanged),
    ),
  countQueued: countQueuedJobs.bind(undefined, database),
  /**
   * Admits work and wakes the scheduler once the write has finished.
   * @param {Job} job - Requested queued job.
   * @param {number} maxQueuedJobs - Durable queue capacity.
   * @param {IdempotentRequest | undefined} idempotency - Optional replay key.
   * @return {Effect.Effect<Admission, DatabaseError>} Admission outcome.
   */
  createIfCapacity: (
    job: Job,
    maxQueuedJobs: number,
    idempotency?: IdempotentRequest,
  ): Effect.Effect<Admission, DatabaseError> =>
    createJobIfCapacity(database, job, maxQueuedJobs, idempotency).pipe(
      Effect.tap(() => Effect.sync((): void => publishJob(job.id))),
    ),
  getById: getJobById.bind(undefined, database),
  getResult: getJobResult.bind(undefined, database),
  listResults: listJobResults.bind(undefined, database),
  listRunning: listRunningJobs.bind(undefined, database),
  peekNextQueued: peekNextQueuedJob.bind(undefined, database),
  ping: pingJobRepository.bind(undefined, database),
  /**
   * Commits sampling progress before waking subscribers to the job.
   * @param {string} id - Running job identifier.
   * @param {JobProgress} progress - Latest reported sampling progress.
   * @return {Effect.Effect<void, DatabaseError>} The durable update.
   */
  recordProgress: (
    id: string,
    progress: JobProgress,
  ): Effect.Effect<void, DatabaseError> =>
    recordJobProgress(database, id, progress).pipe(
      Effect.tap(() => Effect.sync((): void => publishJob(id, false))),
    ),
  renewLease: renewJobLease.bind(undefined, database),
  /**
   * Stores a cancellation request and signals its active engine watcher.
   * @param {string} id - Job being cancelled.
   * @return {Effect.Effect<Option.Option<Job>, DatabaseError>} The changed job.
   */
  requestCancellation: (
    id: string,
  ): Effect.Effect<Option.Option<Job>, DatabaseError> =>
    requestJobCancellation(database, id).pipe(Effect.tap(notifyChanged)),
  saveResults: saveJobResults.bind(undefined, database),
  /**
   * Sends notifications after the transactional state transition.
   * @param {JobTransition} transition - Requested job state change.
   * @return {Effect.Effect<Option.Option<Job>, DatabaseError>} The changed job.
   */
  transition: (
    transition: JobTransition,
  ): Effect.Effect<Option.Option<Job>, DatabaseError> =>
    transitionJob(database, publicBaseUrl, transition).pipe(
      Effect.tap(notifyChanged),
    ),
});

/** Durable job persistence. Swap this layer to migrate to another database. */
class JobRepository extends Effect.Service<JobRepository>()(
  ServiceTag.jobRepository,
  {
    effect: Effect.all([DatabaseService, ConfigService]).pipe(
      Effect.map(
        ([service, config]: readonly [
          DatabaseServiceShape,
          PlatformConfig,
        ]): JobRepositoryShape =>
          createJobRepository(service.database, config.callbacks.publicBaseUrl),
      ),
    ),
  },
) {}

export { createJobRepository, JobRepository };
