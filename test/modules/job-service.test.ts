import { afterEach, describe, expect, test } from "bun:test";
import type { PlatformConfig } from "@app/core/config/config.types";
import { ErrorTag } from "@app/core/errors/error.constants";
import type {
  DatabaseError,
  JobNotFoundError,
} from "@app/core/errors/error.types";
import type { DatabaseServiceShape } from "@app/infrastructure/database/database.types";
import { createJobRepository } from "@app/infrastructure/database/repository/jobs/job-repository.service";
import { requestHash } from "@app/modules/jobs/admission/job-hashing.helpers";
import {
  JobStatus,
  OutputFormat,
  OutputMimeType,
} from "@app/modules/jobs/job.constants";
import type {
  JobRepositoryShape,
  JobServiceError,
  JobServiceShape,
} from "@app/modules/jobs/job.interface";
import { cancelJob, getJobResult } from "@app/modules/jobs/job.service";
import type {
  IdempotentRequest,
  Job,
  JobCreateRequest,
  JobResponse,
  JobResult,
} from "@app/modules/jobs/job.types";
import {
  createJobServiceFixture,
  type JobServiceFixture,
} from "@test/fixtures/job-service.fixture";
import {
  createJobFixture,
  createPlatformConfigFixture,
  createTestDatabase,
  JobRequestFixture,
  TestCallback,
  TestIdentifier,
} from "@test/fixtures/platform.fixture";
import {
  TestCaller,
  TestInstant,
  TestTempRoot,
} from "@test/fixtures/test.constants";
import { Effect, Either } from "effect";

/** Databases created by job-service integration tests. */
const JobServiceDatabases: DatabaseServiceShape[] = [];

/**
 * Creates a tracked job service backed by an in-memory durable repository.
 *
 * @param {PlatformConfig} config - Test platform configuration.
 * @returns {Effect.Effect<JobServiceShape>} Ready job application service.
 */
const openJobService = (
  config: PlatformConfig,
): Effect.Effect<JobServiceShape> =>
  createJobServiceFixture(config).pipe(
    Effect.map((fixture: JobServiceFixture): JobServiceShape => {
      JobServiceDatabases.push(fixture.database);
      return fixture.service;
    }),
  );

/**
 * Submits the canonical valid fixture through one application service.
 *
 * @param {JobServiceShape} service - Job application service.
 * @returns {Effect.Effect<JobResponse, JobServiceError>} Admission effect.
 */
const submitValidFixture = (
  service: JobServiceShape,
): Effect.Effect<JobResponse, JobServiceError> =>
  service.submit(JobRequestFixture, TestCaller.rateLimitKey);

/**
 * Submits a decoded request and materializes the typed failure channel as Either.
 *
 * @param {JobServiceShape} service - Job application service.
 * @param {JobCreateRequest} request - Schema-valid request fixture.
 * @returns {Effect.Effect<Either.Either<JobResponse, JobServiceError>>} Materialized result.
 */
const submitAsEither = (
  service: JobServiceShape,
  request: JobCreateRequest,
): Effect.Effect<Either.Either<JobResponse, JobServiceError>> =>
  Effect.either(service.submit(request, TestCaller.rateLimitKey));

afterEach((): void => {
  for (const database of JobServiceDatabases.splice(0)) {
    database.client.close();
  }
});

/** One idempotency key, reused across the retry scenarios. */
const RetryKey: string = "service-retry-key";

/** One caller, since these scenarios are about keys and not identity. */
const TestScope: string = "scope-a";

describe("job service admission", (): void => {
  test("accepts a fully valid request into the durable queue", async (): Promise<void> => {
    const config: PlatformConfig = createPlatformConfigFixture(
      `${TestTempRoot}/job-service-valid`,
    );
    const response: JobResponse = await Effect.runPromise(
      openJobService(config).pipe(Effect.flatMap(submitValidFixture)),
    );
    expect(response.status).toBe(JobStatus.queued);
    expect(response.request.model).toBe(TestIdentifier.model);
    expect(response.error).toBeNull();
    expect("engineId" in response).toBe(false);
    expect("remoteJobId" in response).toBe(false);
    expect("leaseUntil" in response).toBe(false);
    expect("cost" in response).toBe(false);
  });

  test("keeps persisted result metadata private until the job succeeds", async (): Promise<void> => {
    const database: DatabaseServiceShape = createTestDatabase();
    JobServiceDatabases.push(database);
    const repository: JobRepositoryShape = createJobRepository(
      database.database,
      TestCallback.publicBaseUrl,
    );
    const queued: Job = createJobFixture("partial-result-job");
    await Effect.runPromise(repository.createIfCapacity(queued, 10));
    await Effect.runPromise(
      repository.claim(queued.id, TestInstant.leaseRenewed, 1),
    );
    const metadata: JobResult = {
      index: 0,
      jobId: queued.id,
      mimeType: OutputMimeType[OutputFormat.png],
      path: `${TestTempRoot}/partial-result.png`,
      sha256: "test-sha256",
      sizeBytes: 5,
    };
    await Effect.runPromise(repository.saveResults([metadata]));
    const premature: Either.Either<
      JobResult,
      DatabaseError | JobNotFoundError
    > = await Effect.runPromise(
      Effect.either(getJobResult(repository, queued.id, 0)),
    );
    expect(Either.isLeft(premature)).toBe(true);
    await Effect.runPromise(
      repository.transition({
        changes: {},
        from: JobStatus.running,
        id: queued.id,
        to: JobStatus.succeeded,
      }),
    );
    const completed: JobResult = await Effect.runPromise(
      getJobResult(repository, queued.id, 0),
    );
    expect(completed.sha256).toBe(metadata.sha256);
  });

  // Shape validation now belongs to the transport pipe; what remains here is
  // the config-bound admission guard, which the schema cannot express.
  test("rejects a schema-valid request naming an unregistered model", async (): Promise<void> => {
    const config: PlatformConfig = createPlatformConfigFixture(
      `${TestTempRoot}/job-service-invalid`,
    );
    const unknownModel: JobCreateRequest = {
      ...JobRequestFixture,
      model: "model-that-is-not-registered",
    };
    const result: Either.Either<JobResponse, JobServiceError> =
      await Effect.runPromise(
        openJobService(config).pipe(
          Effect.flatMap(
            (
              service: JobServiceShape,
            ): Effect.Effect<Either.Either<JobResponse, JobServiceError>> =>
              submitAsEither(service, unknownModel),
          ),
        ),
      );
    expect(Either.isLeft(result)).toBe(true);
    if (Either.isLeft(result)) {
      expect(result.left._tag).toBe(ErrorTag.invalidRequest);
    }
  });
});

describe("job service idempotency", (): void => {
  test("replays the first job and refuses a reused key", async (): Promise<void> => {
    const config: PlatformConfig = createPlatformConfigFixture(
      `${TestTempRoot}/job-service-idempotent`,
    );
    const outcome: {
      readonly first: JobResponse;
      readonly replay: JobResponse;
      readonly clash: Either.Either<JobResponse, JobServiceError>;
    } = await Effect.runPromise(
      openJobService(config).pipe(
        Effect.flatMap((service: JobServiceShape) =>
          Effect.gen(function* idempotentSubmissions() {
            const claim: IdempotentRequest = {
              key: RetryKey,
              requestHash: requestHash(JobRequestFixture),
              scope: TestScope,
            };
            const first: JobResponse = yield* service.submit(
              JobRequestFixture,
              TestCaller.rateLimitKey,
              claim,
            );
            const replay: JobResponse = yield* service.submit(
              JobRequestFixture,
              TestCaller.rateLimitKey,
              claim,
            );
            const other: JobCreateRequest = {
              ...JobRequestFixture,
              prompt: "a materially different image",
            };
            const clash: Either.Either<JobResponse, JobServiceError> =
              yield* Effect.either(
                service.submit(other, TestCaller.rateLimitKey, {
                  key: RetryKey,
                  requestHash: requestHash(other),
                  scope: TestScope,
                }),
              );
            return { clash, first, replay };
          }),
        ),
      ),
    );
    // The retry is answered with the first job, not a second one.
    expect(outcome.replay.id).toBe(outcome.first.id);
    // The reused key is refused rather than guessed at.
    expect(Either.isLeft(outcome.clash)).toBe(true);
    expect(Either.isLeft(outcome.clash) && outcome.clash.left._tag).toBe(
      ErrorTag.idempotencyConflict,
    );
  });

  test("still refuses to cancel a job that ended some other way", async (): Promise<void> => {
    // Making cancellation idempotent must not make it a no-op on a job that
    // ran. `succeeded` is not "cancelled arrived late": reporting it cancelled
    // would tell the caller their credit came back when it did not.
    const database: DatabaseServiceShape = createTestDatabase();
    JobServiceDatabases.push(database);
    const repository: JobRepositoryShape = createJobRepository(
      database.database,
      TestCallback.publicBaseUrl,
    );
    const job: Job = createJobFixture("cancel-after-success");
    await Effect.runPromise(repository.createIfCapacity(job, 10));
    await Effect.runPromise(
      repository.transition({
        changes: {},
        from: JobStatus.queued,
        id: job.id,
        to: JobStatus.running,
      }),
    );
    await Effect.runPromise(
      repository.transition({
        changes: {},
        from: JobStatus.running,
        id: job.id,
        to: JobStatus.succeeded,
      }),
    );
    const refused: Either.Either<JobResponse, JobServiceError> =
      await Effect.runPromise(Effect.either(cancelJob(repository, job.id)));
    expect(Either.isLeft(refused)).toBe(true);
    expect(Either.isLeft(refused) && refused.left._tag).toBe(
      ErrorTag.jobNotCancellable,
    );
  });

  test("cancels twice with the same answer", async (): Promise<void> => {
    const config: PlatformConfig = createPlatformConfigFixture(
      `${TestTempRoot}/job-service-cancel-twice`,
    );
    const outcome: {
      readonly first: JobResponse;
      readonly again: JobResponse;
    } = await Effect.runPromise(
      openJobService(config).pipe(
        Effect.flatMap((service: JobServiceShape) =>
          Effect.gen(function* cancelTwice() {
            const admitted: JobResponse = yield* submitValidFixture(service);
            const first: JobResponse = yield* service.cancel(admitted.id);
            const again: JobResponse = yield* service.cancel(admitted.id);
            return { again, first };
          }),
        ),
      ),
    );
    // "Make sure this job is not running" is answered the same way however
    // many times it is asked. A caller retrying a request whose response it
    // never saw is exactly who asks twice.
    expect(outcome.first.status).toBe(JobStatus.cancelled);
    expect(outcome.again.status).toBe(JobStatus.cancelled);
    expect(outcome.again.id).toBe(outcome.first.id);
  });
});
