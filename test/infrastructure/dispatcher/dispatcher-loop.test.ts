import { afterEach, describe, expect, test } from "bun:test";
import { DatabaseError } from "@app/core/errors/error.types";
import { DispatcherRecoveryScope } from "@app/infrastructure/dispatcher/dispatcher.constants";
import {
  createDispatcher,
  dispatchOne,
  safeDispatchOne,
  safeRecoverRunningJobs,
} from "@app/infrastructure/dispatcher/dispatcher.service";
import type { DispatcherWorkerDependencies } from "@app/infrastructure/dispatcher/dispatcher.types";
import { recoverRemoteJob } from "@app/infrastructure/dispatcher/stages/dispatcher-recovery.service";
import type { EnginePoolShape } from "@app/infrastructure/engine/engine.interface";
import type { EngineReservation } from "@app/infrastructure/engine/engine.types";
import { JobStatus } from "@app/modules/jobs/job.constants";
import type { Job, QueuedJobHead } from "@app/modules/jobs/job.types";
import {
  claimFixtureJob,
  closeTrackedHarnesses,
  completedRemoteJob,
  openTrackedHarness,
  readJob,
  type WorkerHarness,
} from "@test/fixtures/dispatcher-worker.fixture";
import { createJobFixture } from "@test/fixtures/platform.fixture";
import { TestFailureMessage } from "@test/fixtures/test.constants";
import { Deferred, Duration, Effect, Either, Option } from "effect";

/** Job identities used by the dispatcher loop tests. */
const DispatchJobId = {
  claimError: "dispatch-claim-error",
  claimRace: "dispatch-race",
  noCapacity: "dispatch-no-capacity",
  recoveryWriteFailure: "recover-write-failure",
} as const;

/**
 * The recovery loop reads once on startup, then retries a failed read.
 * The deadline ends the test if either loop stops retrying.
 */
const RetryRead = {
  firstScheduled: 2,
  increment: 1,
  retried: 3,
  timeoutSeconds: 3,
} as const;

/** Expected counts for single-iteration scheduling. */
const DispatchCalls = { empty: 0, release: 1 } as const;

/**
 * Admits a queued job so the dispatcher can reach the reservation and claim.
 * @param {WorkerHarness} harness - Harness owning the repository.
 * @param {string} id - Durable job identifier.
 * @return {Promise<Job>} Queued fixture.
 */
const enqueueFixtureJob = async (
  harness: WorkerHarness,
  id: string,
): Promise<Job> => {
  const queued: Job = createJobFixture(id);
  await Effect.runPromise(
    harness.repository.createIfCapacity(
      queued,
      harness.config.queue.maxQueuedJobs,
    ),
  );
  return queued;
};

afterEach(closeTrackedHarnesses);

describe("dispatcher scheduling loop", (): void => {
  test("does nothing while the queue is empty", async (): Promise<void> => {
    const harness: WorkerHarness = openTrackedHarness({
      script: { responses: [completedRemoteJob()] },
    });
    await Effect.runPromise(dispatchOne(harness.dependencies));
    expect(harness.gatewayCalls.submit).toBe(DispatchCalls.empty);
  });

  test("gives the reservation back when the claim loses the race", async (): Promise<void> => {
    const harness: WorkerHarness = openTrackedHarness({
      script: { responses: [completedRemoteJob()] },
    });
    await enqueueFixtureJob(harness, DispatchJobId.claimRace);
    await Effect.runPromise(
      dispatchOne({
        ...harness.dependencies,
        repository: {
          ...harness.repository,
          /**
           * Simulates a competing scheduler taking the job.
           * @return {Effect.Effect<Option.Option<Job>>} Empty claim result.
           */
          claim: (): Effect.Effect<Option.Option<Job>> =>
            Effect.succeed(Option.none()),
        },
      }),
    );
    expect(harness.poolCalls.release).toBe(DispatchCalls.release);
    expect(harness.gatewayCalls.submit).toBe(DispatchCalls.empty);
  });

  test("holds the queue when no engine has capacity", async (): Promise<void> => {
    const harness: WorkerHarness = openTrackedHarness({
      script: { responses: [completedRemoteJob()] },
    });
    const queued: Job = await enqueueFixtureJob(
      harness,
      DispatchJobId.noCapacity,
    );
    const pool: EnginePoolShape = {
      ...harness.dependencies.pool,
      reserve: (): Effect.Effect<Option.Option<EngineReservation>> =>
        Effect.succeed(Option.none()),
    };
    await Effect.runPromise(dispatchOne({ ...harness.dependencies, pool }));
    expect(
      await Effect.runPromise(harness.repository.peekNextQueued()),
    ).toEqual(Option.some({ id: queued.id, model: queued.request.model }));
    expect(harness.gatewayCalls.submit).toBe(DispatchCalls.empty);
  });

  test("releases the reservation after a claim error", async (): Promise<void> => {
    const harness: WorkerHarness = openTrackedHarness({
      script: { responses: [completedRemoteJob()] },
    });
    const failure: DatabaseError = new DatabaseError({
      message: TestFailureMessage.databaseLocked,
    });
    await enqueueFixtureJob(harness, DispatchJobId.claimError);
    const attempted: Either.Either<void, DatabaseError> =
      await Effect.runPromise(
        Effect.either(
          dispatchOne({
            ...harness.dependencies,
            repository: {
              ...harness.repository,
              /**
               * Fails the write after an engine is reserved.
               * @return {Effect.Effect<never, DatabaseError>} Claim failure.
               */
              claim: (): Effect.Effect<never, DatabaseError> =>
                Effect.fail(failure),
            },
          }),
        ),
      );
    expect(attempted).toEqual(Either.left(failure));
    expect(harness.poolCalls.release).toBe(DispatchCalls.release);
    expect(harness.gatewayCalls.submit).toBe(DispatchCalls.empty);
  });

  test("retries queue and lease recovery reads after transient repository failures", async (): Promise<void> => {
    const harness: WorkerHarness = openTrackedHarness({
      script: { responses: [completedRemoteJob()] },
    });
    const failure: DatabaseError = new DatabaseError({
      message: TestFailureMessage.databaseLocked,
    });
    const queueRetried: Deferred.Deferred<void> = Effect.runSync(
      Deferred.make<void>(),
    );
    const recoveryRetried: Deferred.Deferred<void> = Effect.runSync(
      Deferred.make<void>(),
    );
    let failedQueueRead: boolean = false;
    let recoveryReads: number = DispatchCalls.empty;
    const dependencies: DispatcherWorkerDependencies = {
      ...harness.dependencies,
      repository: {
        ...harness.repository,
        /**
         * Fails the first scheduled read after startup.
         * @return {Effect.Effect<readonly Job[], DatabaseError>} Running jobs.
         */
        listRunning: (): Effect.Effect<readonly Job[], DatabaseError> =>
          Effect.suspend((): Effect.Effect<readonly Job[], DatabaseError> => {
            recoveryReads += RetryRead.increment;
            if (recoveryReads === RetryRead.firstScheduled)
              return Effect.fail(failure);
            if (recoveryReads === RetryRead.retried) {
              return Deferred.succeed(recoveryRetried, undefined).pipe(
                Effect.as([]),
              );
            }
            return Effect.succeed([]);
          }),
        /**
         * Fails the first queue read and signals on retry.
         * @return {Effect.Effect<Option.Option<QueuedJobHead>, DatabaseError>}
         * Queue head after the transient error.
         */
        peekNextQueued: (): Effect.Effect<
          Option.Option<QueuedJobHead>,
          DatabaseError
        > =>
          Effect.suspend(
            (): Effect.Effect<Option.Option<QueuedJobHead>, DatabaseError> => {
              if (failedQueueRead) {
                return Deferred.succeed(queueRetried, undefined).pipe(
                  Effect.as(Option.none()),
                );
              }
              failedQueueRead = true;
              return Effect.fail(failure);
            },
          ),
      },
    };
    await Effect.runPromise(
      Effect.raceFirst(
        createDispatcher(dependencies).run,
        Deferred.await(queueRetried).pipe(
          Effect.zipRight(Deferred.await(recoveryRetried)),
        ),
      ).pipe(Effect.timeout(Duration.seconds(RetryRead.timeoutSeconds))),
    );
    expect(recoveryReads).toBe(RetryRead.retried);
    expect(harness.gatewayCalls.submit).toBe(DispatchCalls.empty);
  });

  test("contains repository failures inside one loop iteration", async (): Promise<void> => {
    const harness: WorkerHarness = openTrackedHarness({
      script: { responses: [completedRemoteJob()] },
    });
    const dependencies: DispatcherWorkerDependencies = {
      ...harness.dependencies,
      repository: {
        ...harness.repository,
        /**
         * Fails the recovery read.
         * @return {Effect.Effect<readonly Job[], DatabaseError>} Read failure.
         */
        listRunning: (): Effect.Effect<readonly Job[], DatabaseError> =>
          Effect.fail(
            new DatabaseError({ message: TestFailureMessage.databaseGone }),
          ),
        peekNextQueued: (): Effect.Effect<never, DatabaseError> =>
          Effect.fail(
            new DatabaseError({ message: TestFailureMessage.databaseGone }),
          ),
      },
    };
    // Neither call may escape: both back a long-lived operational loop.
    await Effect.runPromise(safeDispatchOne(dependencies));
    await Effect.runPromise(
      safeRecoverRunningJobs(dependencies, DispatcherRecoveryScope.allRunning),
    );
    expect(createDispatcher(dependencies).run).toBeDefined();
  });

  test("logs instead of throwing when incomplete recovery cannot be written", async (): Promise<void> => {
    const harness: WorkerHarness = openTrackedHarness({
      script: { responses: [completedRemoteJob()] },
    });
    const job: Job = await claimFixtureJob(
      harness,
      DispatchJobId.recoveryWriteFailure,
    );
    await Effect.runPromise(
      recoverRemoteJob(job, {
        ...harness.dependencies,
        repository: {
          ...harness.repository,
          transition: (): Effect.Effect<Option.Option<Job>, DatabaseError> =>
            Effect.fail(
              new DatabaseError({ message: TestFailureMessage.databaseLocked }),
            ),
        },
      }),
    );
    expect((await readJob(harness, job.id)).status).toBe(JobStatus.running);
  });
});
