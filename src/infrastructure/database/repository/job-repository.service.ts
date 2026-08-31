import { ConfigService } from "@app/core/config/config.service";
import type { PlatformConfig } from "@app/core/config/config.types";
import { ServiceTag } from "@app/core/runtime/service.constants";
import { DatabaseService } from "@app/infrastructure/database/database.service";
import type {
  DatabaseServiceShape,
  PlatformDatabase,
} from "@app/infrastructure/database/database.types";
import { createJobIfCapacity } from "@app/infrastructure/database/repository/job-admission.helpers";
import {
  countQueuedJobs,
  getJobById,
  getJobResult,
  listJobResults,
  listRunningJobs,
  peekNextQueuedJob,
  pingJobRepository,
} from "@app/infrastructure/database/repository/job-repository-read.helpers";
import {
  bindRemoteJob,
  claimQueuedJob,
  recordJobProgress,
  renewJobLease,
  requestJobCancellation,
  saveJobResults,
  transitionJob,
} from "@app/infrastructure/database/repository/job-repository-write.helpers";
import type { JobRepositoryShape } from "@app/modules/jobs/job.interface";
import { Effect } from "effect";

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
  claim: claimQueuedJob.bind(undefined, database),
  countQueued: countQueuedJobs.bind(undefined, database),
  createIfCapacity: createJobIfCapacity.bind(undefined, database),
  getById: getJobById.bind(undefined, database),
  getResult: getJobResult.bind(undefined, database),
  listResults: listJobResults.bind(undefined, database),
  listRunning: listRunningJobs.bind(undefined, database),
  peekNextQueued: peekNextQueuedJob.bind(undefined, database),
  ping: pingJobRepository.bind(undefined, database),
  recordProgress: recordJobProgress.bind(undefined, database),
  renewLease: renewJobLease.bind(undefined, database),
  requestCancellation: requestJobCancellation.bind(undefined, database),
  saveResults: saveJobResults.bind(undefined, database),
  transition: transitionJob.bind(undefined, database, publicBaseUrl),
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
