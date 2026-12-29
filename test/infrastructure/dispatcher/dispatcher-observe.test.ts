import { afterEach, describe, expect, test } from "bun:test";
import {
  EngineBusyError,
  EngineUnavailableError,
} from "@app/core/errors/error.types";
import { DispatcherObservationSetting } from "@app/infrastructure/dispatcher/dispatcher.constants";
import type {
  DispatcherObservation,
  DispatcherWorkerDependencies,
} from "@app/infrastructure/dispatcher/dispatcher.types";
import { observeRemoteJob } from "@app/infrastructure/dispatcher/stages/dispatcher-observe.service";
import { EngineJobStatus } from "@app/infrastructure/engine/engine.constants";
import type { EngineGatewayError } from "@app/infrastructure/engine/engine.interface";
import type { EngineJob } from "@app/infrastructure/engine/engine.types";
import { JobStatus } from "@app/modules/jobs/job.constants";
import type { Job } from "@app/modules/jobs/job.types";
import {
  claimFixtureJob,
  closeTrackedHarnesses,
  completedRemoteJob,
  openTrackedHarness,
  RemoteJobId,
  readJob,
  type WorkerHarness,
} from "@test/fixtures/dispatcher-worker.fixture";
import { TestFailureMessage, TestInstant } from "@test/fixtures/test.constants";
import { Duration, Effect, Option, Stream } from "effect";

/** Short leases let the heartbeat renew twice before the test deadline. */
const ObservationTiming = {
  leaseSeconds: 0.03,
  ownershipLostOnRenewal: 3,
  timeoutSeconds: 3,
} as const;

/** Expected counts for clean reconnects and observed frames. */
const ObservationCalls = { empty: 0, failure: 1, frames: 2 } as const;

/** Job identities and fixture transport errors used by these scenarios. */
const ObservationFixture = {
  busy: "observe-busy",
  busyMessage: "engine is temporarily busy",
  eof: "observe-end-of-stream",
  lease: "observe-lease",
  settled: "observe-already-settled",
} as const;

/**
 * Claims and binds a job so the stream observes a durable remote identity.
 * @param {WorkerHarness} harness - Harness owning the repository.
 * @param {string} id - Durable job identifier.
 * @return {Promise<Job>} Running job bound to the fixture engine.
 */
const bindFixtureJob = async (
  harness: WorkerHarness,
  id: string,
): Promise<Job> => {
  const claimed: Job = await claimFixtureJob(harness, id);
  const bound: Option.Option<Job> = await Effect.runPromise(
    harness.repository.bindRemote(
      claimed.id,
      harness.engine.id,
      RemoteJobId,
      TestInstant.farFuture,
    ),
  );
  return Option.getOrThrow(bound);
};

/**
 * Runs observation with a deadline so a regression cannot leave a fiber behind.
 * @param {WorkerHarness} harness - Harness owning the remote engine.
 * @param {Job} job - Running job bound to the fixture engine.
 * @param {DispatcherWorkerDependencies} dependencies - Test services.
 * @param {number} consecutiveFailures - Failures on prior connections.
 * @return {Promise<void>} Completed observation.
 */
const runObservation = (
  harness: WorkerHarness,
  job: Job,
  dependencies: DispatcherWorkerDependencies,
  consecutiveFailures: number = DispatcherObservationSetting.initialFailures,
): Promise<void> => {
  const context: DispatcherObservation = {
    consecutiveFailures,
    engine: harness.engine,
    remoteJobId: RemoteJobId,
  };
  return Effect.runPromise(
    observeRemoteJob(job, context, dependencies).pipe(
      Effect.timeout(Duration.seconds(ObservationTiming.timeoutSeconds)),
    ),
  );
};

afterEach(closeTrackedHarnesses);

describe("dispatcher stream observation", (): void => {
  test("reconnects a busy subscription without recording an engine failure", async (): Promise<void> => {
    const harness: WorkerHarness = openTrackedHarness({
      script: { responses: [completedRemoteJob()] },
    });
    const job: Job = await bindFixtureJob(harness, ObservationFixture.busy);
    let refused: boolean = false;
    await runObservation(harness, job, {
      ...harness.dependencies,
      gateway: {
        ...harness.dependencies.gateway,
        /**
         * Refuses one connection before accepting the next subscription.
         * @return {Stream.Stream<EngineJob, EngineGatewayError>} Engine events.
         */
        observe: (): Stream.Stream<EngineJob, EngineGatewayError> => {
          if (refused) return Stream.succeed(completedRemoteJob());
          refused = true;
          return Stream.fail(
            new EngineBusyError({
              engineId: harness.engine.id,
              message: ObservationFixture.busyMessage,
            }),
          );
        },
      },
    });
    expect((await readJob(harness, job.id)).status).toBe(JobStatus.succeeded);
    expect(harness.poolCalls.failure).toBe(ObservationCalls.empty);
    expect(harness.gatewayCalls.submit).toBe(ObservationCalls.empty);
  });

  test("renews an idle subscription lease until ownership is lost", async (): Promise<void> => {
    const harness: WorkerHarness = openTrackedHarness({
      script: { responses: [completedRemoteJob()] },
    });
    const job: Job = await bindFixtureJob(harness, ObservationFixture.lease);
    const renewedIds: string[] = [];
    await runObservation(harness, job, {
      ...harness.dependencies,
      config: {
        ...harness.config,
        queue: {
          ...harness.config.queue,
          leaseSeconds: ObservationTiming.leaseSeconds,
        },
      },
      gateway: {
        ...harness.dependencies.gateway,
        /**
         * Holds a silent stream until the heartbeat stops it.
         * @return {Stream.Stream<never>} Idle connection.
         */
        observe: (): Stream.Stream<never> => Stream.never,
      },
      repository: {
        ...harness.repository,
        /**
         * Refuses renewal when the worker loses ownership.
         * @param {string} id - Job being renewed.
         * @return {Effect.Effect<boolean>} Lease ownership.
         */
        renewLease: (id: string): Effect.Effect<boolean> =>
          Effect.sync((): boolean => {
            renewedIds.push(id);
            return renewedIds.length < ObservationTiming.ownershipLostOnRenewal;
          }),
      },
    });
    expect(renewedIds).toHaveLength(ObservationTiming.ownershipLostOnRenewal);
    expect(renewedIds.every((id: string): boolean => id === job.id)).toBe(true);
    expect((await readJob(harness, job.id)).status).toBe(JobStatus.running);
    expect(harness.poolCalls.failure).toBe(ObservationCalls.empty);
  });

  test("reconnects after an active stream ends and resets its prior failure count", async (): Promise<void> => {
    const harness: WorkerHarness = openTrackedHarness({
      script: { responses: [completedRemoteJob()] },
    });
    const job: Job = await bindFixtureJob(harness, ObservationFixture.eof);
    let sentProgress: boolean = false;
    await runObservation(
      harness,
      job,
      {
        ...harness.dependencies,
        gateway: {
          ...harness.dependencies.gateway,
          /**
           * Ends after a running frame, then serves the terminal result.
           * @return {Stream.Stream<EngineJob>} Frames for one subscription.
           */
          observe: (): Stream.Stream<EngineJob> => {
            if (sentProgress) return Stream.succeed(completedRemoteJob());
            sentProgress = true;
            return Stream.succeed({
              error: null,
              id: RemoteJobId,
              result: null,
              status: EngineJobStatus.running,
            });
          },
        },
      },
      harness.engine.circuitBreaker.failureThreshold -
        DispatcherObservationSetting.firstFailure,
    );
    expect((await readJob(harness, job.id)).status).toBe(JobStatus.succeeded);
    expect(harness.poolCalls.failure).toBe(ObservationCalls.failure);
    expect(harness.poolCalls.success).toBe(ObservationCalls.frames);
    expect(harness.gatewayCalls.submit).toBe(ObservationCalls.empty);
  });

  test.each([
    ["a late successful frame", Effect.succeed(completedRemoteJob())],
    [
      "a late stream error",
      Effect.fail(
        new EngineUnavailableError({ message: TestFailureMessage.engineDown }),
      ),
    ],
  ] as const)(
    "ignores %s after the durable job has already settled",
    async (_scenario: string, frame: Effect.Effect<
      EngineJob,
      EngineGatewayError
    >): Promise<void> => {
      const harness: WorkerHarness = openTrackedHarness({
        script: { responses: [completedRemoteJob()] },
      });
      const job: Job = await bindFixtureJob(
        harness,
        ObservationFixture.settled,
      );
      await runObservation(harness, job, {
        ...harness.dependencies,
        gateway: {
          ...harness.dependencies.gateway,
          /**
           * Commits a terminal state while the subscription is open.
           * @return {Stream.Stream<EngineJob, EngineGatewayError>} Stale event.
           */
          observe: (): Stream.Stream<EngineJob, EngineGatewayError> =>
            Stream.fromEffect(
              harness.repository
                .transition({
                  changes: {},
                  from: JobStatus.running,
                  id: job.id,
                  to: JobStatus.cancelled,
                })
                .pipe(Effect.orDie, Effect.zipRight(frame)),
            ),
        },
      });
      expect((await readJob(harness, job.id)).status).toBe(JobStatus.cancelled);
      expect(harness.written).toEqual([]);
      expect(harness.poolCalls.failure).toBe(ObservationCalls.empty);
      expect(harness.poolCalls.success).toBe(ObservationCalls.empty);
    },
  );
});
