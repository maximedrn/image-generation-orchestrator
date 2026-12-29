import { afterEach, describe, expect, test } from "bun:test";
import {
  DatabaseError,
  EngineJobNotFoundError,
  EngineUnavailableError,
} from "@app/core/errors/error.types";
import type { DispatcherWorkerDependencies } from "@app/infrastructure/dispatcher/dispatcher.types";
import { observeRemoteJob } from "@app/infrastructure/dispatcher/stages/dispatcher-observe.service";
import { cancelUnboundRemoteJob } from "@app/infrastructure/dispatcher/stages/dispatcher-submission.service";
import { processClaimedJob } from "@app/infrastructure/dispatcher/stages/dispatcher-worker.service";
import type { EngineGatewayError } from "@app/infrastructure/engine/engine.interface";
import type { EngineJob } from "@app/infrastructure/engine/engine.types";
import type { InputImage } from "@app/modules/images/image.types";
import { JobStatus } from "@app/modules/jobs/job.constants";
import type { JobRepositoryShape } from "@app/modules/jobs/job.interface";
import type { Job } from "@app/modules/jobs/job.types";
import {
  claimFixtureJob,
  closeTrackedHarnesses,
  completedRemoteJob,
  openTrackedHarness,
  RemoteJobId,
  type WorkerHarness,
} from "@test/fixtures/dispatcher-worker.fixture";
import { TestFailureMessage } from "@test/fixtures/test.constants";
import { Effect, Option, Stream } from "effect";

/**
 * Replaces the harness gateway so every upstream call fails.
 *
 * @param {WorkerHarness} harness - Harness to derive dependencies from.
 * @returns {DispatcherWorkerDependencies} Dependencies with a failing gateway.
 */
const withFailingGateway = (
  harness: WorkerHarness,
): DispatcherWorkerDependencies => ({
  ...harness.dependencies,
  gateway: {
    ...harness.dependencies.gateway,
    cancel: (): Effect.Effect<EngineJob, EngineGatewayError> =>
      Effect.fail(
        new EngineUnavailableError({ message: TestFailureMessage.engineDown }),
      ),
    /**
     * Supplies the simulated engine stream.
     * @return {Stream.Stream<EngineJob, EngineGatewayError>} Events.
     */
    observe: (): Stream.Stream<EngineJob, EngineGatewayError> =>
      Stream.fail(
        new EngineUnavailableError({ message: TestFailureMessage.engineDown }),
      ),
  },
});

afterEach(closeTrackedHarnesses);

describe("dispatcher polling gives up safely", (): void => {
  test("stops polling once the engine circuit threshold is reached", async (): Promise<void> => {
    const harness: WorkerHarness = openTrackedHarness({
      script: { responses: [completedRemoteJob()] },
    });
    const job: Job = await claimFixtureJob(harness, "poll-threshold");
    await Effect.runPromise(
      harness.repository.bindRemote(
        job.id,
        harness.engine.id,
        RemoteJobId,
        "2026-08-14T12:10:00.000Z",
      ),
    );
    await Effect.runPromise(
      observeRemoteJob(
        job,
        {
          consecutiveFailures: 0,
          engine: harness.engine,
          remoteJobId: RemoteJobId,
        },
        withFailingGateway(harness),
      ),
    );
    // The job stays running: lease recovery, not this worker, owns it now.
    const current: Option.Option<Job> = await Effect.runPromise(
      harness.repository.getById(job.id),
    );
    expect(Option.isSome(current)).toBe(true);
    if (Option.isSome(current)) {
      expect(current.value.status).toBe(JobStatus.running);
    }
    // One failure recorded per attempt, up to the configured threshold.
    expect(harness.poolCalls.failure).toBe(
      harness.engine.circuitBreaker.failureThreshold,
    );
  });

  test("stops polling when the durable job disappeared", async (): Promise<void> => {
    const harness: WorkerHarness = openTrackedHarness({
      script: { responses: [completedRemoteJob()] },
    });
    await Effect.runPromise(
      observeRemoteJob(
        {
          ...(await claimFixtureJob(harness, "poll-gone")),
          id: "never-existed",
        },
        {
          consecutiveFailures: 0,
          engine: harness.engine,
          remoteJobId: RemoteJobId,
        },
        harness.dependencies,
      ),
    );
    expect(harness.gatewayCalls.poll).toBe(0);
  });

  test("stops polling when the job left the running state", async (): Promise<void> => {
    const harness: WorkerHarness = openTrackedHarness({
      script: { responses: [completedRemoteJob()] },
    });
    const job: Job = await claimFixtureJob(harness, "poll-not-running");
    await Effect.runPromise(
      harness.repository.transition({
        changes: {},
        from: JobStatus.running,
        id: job.id,
        to: JobStatus.cancelled,
      }),
    );
    await Effect.runPromise(
      observeRemoteJob(
        job,
        {
          consecutiveFailures: 0,
          engine: harness.engine,
          remoteJobId: RemoteJobId,
        },
        harness.dependencies,
      ),
    );
    expect(harness.gatewayCalls.poll).toBe(0);
  });
});

describe("dispatcher submission failure containment", (): void => {
  test("records a scheduler failure when unbound remote cancellation fails", async (): Promise<void> => {
    const harness: WorkerHarness = openTrackedHarness({
      script: { responses: [completedRemoteJob()] },
    });
    await Effect.runPromise(
      cancelUnboundRemoteJob(
        harness.reservation,
        RemoteJobId,
        withFailingGateway(harness),
      ),
    );
    expect(harness.poolCalls.failure).toBe(1);
    expect(harness.poolCalls.success).toBe(0);
  });

  test("gives the engine slot back when binding cannot be persisted", async (): Promise<void> => {
    const harness: WorkerHarness = openTrackedHarness({
      script: { responses: [completedRemoteJob()] },
    });
    const job: Job = await claimFixtureJob(harness, "bind-failure");
    const repository: JobRepositoryShape = {
      ...harness.repository,
      bindRemote: (): Effect.Effect<Option.Option<Job>, DatabaseError> =>
        Effect.fail(
          new DatabaseError({ message: TestFailureMessage.databaseLocked }),
        ),
    };
    await Effect.runPromise(
      processClaimedJob(job, harness.reservation, {
        ...harness.dependencies,
        config: {
          ...harness.config,
          queue: {
            ...harness.config.queue,
            leaseSeconds: 0,
            recoveryIntervalSeconds: 0,
          },
        },
        repository,
      }),
    );
    expect(harness.gatewayCalls.submit).toBe(1);
    // The orphan remote job is cancelled and never polled.
    expect(harness.gatewayCalls.cancel).toBe(1);
    expect(harness.gatewayCalls.poll).toBe(0);
    // Crucially the reservation is released instead of being pinned forever.
    expect(harness.poolCalls.release).toBe(1);
  });
});

describe("dispatcher persistence failures stay contained", (): void => {
  test("logs instead of throwing when the retry transition cannot be written", async (): Promise<void> => {
    const harness: WorkerHarness = openTrackedHarness({
      script: {
        responses: [],
        submitError: new EngineUnavailableError({
          message: TestFailureMessage.engineDown,
        }),
      },
    });
    const job: Job = await claimFixtureJob(harness, "retry-write-failure");
    const repository: JobRepositoryShape = {
      ...harness.repository,
      transition: (): Effect.Effect<Option.Option<Job>, DatabaseError> =>
        Effect.fail(
          new DatabaseError({ message: TestFailureMessage.databaseLocked }),
        ),
    };
    // A failing transition must not escape: the worker owns a reservation.
    await Effect.runPromise(
      processClaimedJob(job, harness.reservation, {
        ...harness.dependencies,
        repository,
      }),
    );
    expect(harness.poolCalls.failure).toBe(1);
    expect(harness.poolCalls.release).toBe(1);
  });

  // The sibling case above loses the transition after an engine failure; this
  // one loses it after a purely local resolution failure, which takes the other
  // branch and must stay just as contained.
  test("logs instead of throwing when a resolution retry cannot be written", async (): Promise<void> => {
    const harness: WorkerHarness = openTrackedHarness({
      script: { responses: [completedRemoteJob()] },
    });
    const job: Job = await claimFixtureJob(harness, "resolution-write-failure");
    await Effect.runPromise(
      processClaimedJob(job, harness.reservation, {
        ...harness.dependencies,
        inputRepository: {
          ...harness.dependencies.inputRepository,
          listForJob: (): Effect.Effect<readonly InputImage[], DatabaseError> =>
            Effect.fail(
              new DatabaseError({ message: TestFailureMessage.databaseGone }),
            ),
        },
        repository: {
          ...harness.repository,
          transition: (): Effect.Effect<Option.Option<Job>, DatabaseError> =>
            Effect.fail(
              new DatabaseError({ message: TestFailureMessage.databaseLocked }),
            ),
        },
      }),
    );
    // Nothing reached the engine, so the breaker stays closed and the slot goes
    // back even though neither the inputs nor the retry could be written.
    expect(harness.gatewayCalls.submit).toBe(0);
    expect(harness.poolCalls.failure).toBe(0);
    expect(harness.poolCalls.release).toBe(1);
  });

  test("defers to lease recovery when polling loses durable storage", async (): Promise<void> => {
    const harness: WorkerHarness = openTrackedHarness({
      script: { responses: [completedRemoteJob()] },
    });
    const job: Job = await claimFixtureJob(harness, "poll-database-loss");
    const repository: JobRepositoryShape = {
      ...harness.repository,
      getById: (): Effect.Effect<Option.Option<Job>, DatabaseError> =>
        Effect.fail(
          new DatabaseError({ message: TestFailureMessage.databaseGone }),
        ),
    };
    await Effect.runPromise(
      processClaimedJob(job, harness.reservation, {
        ...harness.dependencies,
        repository,
      }),
    );
    // Contained: the reservation is released rather than leaked on failure.
    expect(harness.poolCalls.release).toBe(1);
  });
});

describe("remote job lost by the engine", (): void => {
  test("requeues instead of polling a remote job the engine forgot", async (): Promise<void> => {
    const harness: WorkerHarness = openTrackedHarness({
      script: { responses: [completedRemoteJob()] },
    });
    const job: Job = await claimFixtureJob(harness, "remote-forgotten");
    await Effect.runPromise(
      harness.repository.bindRemote(
        job.id,
        harness.engine.id,
        RemoteJobId,
        "2026-08-14T12:30:00.000Z",
      ),
    );
    await Effect.runPromise(
      observeRemoteJob(
        job,
        {
          consecutiveFailures: 0,
          engine: harness.engine,
          remoteJobId: RemoteJobId,
        },
        {
          ...harness.dependencies,
          gateway: {
            ...harness.dependencies.gateway,
            /**
             * Supplies the simulated engine stream.
             * @return {Stream.Stream<EngineJob, EngineGatewayError>} Events.
             */
            observe: (): Stream.Stream<EngineJob, EngineGatewayError> =>
              Stream.fail(
                new EngineJobNotFoundError({
                  engineId: harness.engine.id,
                  message: "engine no longer knows this remote job",
                }),
              ),
          },
        },
      ),
    );
    const current: Option.Option<Job> = await Effect.runPromise(
      harness.repository.getById(job.id),
    );
    expect(Option.isSome(current)).toBe(true);
    if (Option.isSome(current)) {
      // The binding is released so the work can be submitted again, instead of
      // holding a running slot against a job the engine will never return.
      expect(current.value.status).toBe(JobStatus.queued);
      expect(current.value.remoteJobId).toBeUndefined();
    }
    // A forgotten job is not an engine outage, so the breaker stays closed.
    expect(harness.poolCalls.failure).toBe(0);
  });
});
