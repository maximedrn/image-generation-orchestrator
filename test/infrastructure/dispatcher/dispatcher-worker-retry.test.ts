import { afterEach, describe, expect, test } from "bun:test";
import {
  DatabaseError,
  EngineUnavailableError,
  StorageError,
} from "@app/core/errors/error.types";
import {
  DispatcherErrorCode,
  DispatcherErrorMessage,
} from "@app/infrastructure/dispatcher/dispatcher.constants";
import type { DispatcherWorkerDependencies } from "@app/infrastructure/dispatcher/dispatcher.types";
import { processClaimedJob } from "@app/infrastructure/dispatcher/stages/dispatcher-worker.service";
import { EngineJobStatus } from "@app/infrastructure/engine/engine.constants";
import type { InputImage } from "@app/modules/images/image.types";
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
import {
  createInputImageFixture,
  TestIdentifier,
} from "@test/fixtures/platform.fixture";
import { TestFailureMessage } from "@test/fixtures/test.constants";
import { Effect } from "effect";

afterEach(closeTrackedHarnesses);

describe("dispatcher worker retry policy", (): void => {
  test("requeues the job when submission fails inside the retry budget", async (): Promise<void> => {
    const harness: WorkerHarness = openTrackedHarness({
      maxAttempts: 3,
      script: {
        responses: [],
        submitError: new EngineUnavailableError({
          message: TestFailureMessage.engineDown,
        }),
      },
    });
    const job: Job = await claimFixtureJob(harness, "worker-retry");
    await Effect.runPromise(
      processClaimedJob(job, harness.reservation, harness.dependencies),
    );
    const settled: Job = await readJob(harness, job.id);
    expect(settled.status).toBe(JobStatus.queued);
    expect(settled.errorCode).toBeUndefined();
    expect(harness.poolCalls.failure).toBe(1);
    expect(harness.poolCalls.release).toBe(1);
  });

  test("fails the job once the submission retry budget is exhausted", async (): Promise<void> => {
    const harness: WorkerHarness = openTrackedHarness({
      maxAttempts: 1,
      script: {
        responses: [],
        submitError: new EngineUnavailableError({
          message: TestFailureMessage.engineDown,
        }),
      },
    });
    const job: Job = await claimFixtureJob(harness, "worker-exhausted");
    await Effect.runPromise(
      processClaimedJob(job, harness.reservation, harness.dependencies),
    );
    const settled: Job = await readJob(harness, job.id);
    expect(settled.status).toBe(JobStatus.failed);
    expect(settled.errorCode).toBe(DispatcherErrorCode.engine);
    expect(settled.errorMessage).toBe(
      DispatcherErrorMessage.engineRetryExhausted,
    );
  });

  // A local read failure says nothing about the engine, so it applies the job
  // retry policy without recording a failure against the circuit breaker.
  test("retries a job whose inputs cannot be read, sparing the engine", async (): Promise<void> => {
    const harness: WorkerHarness = openTrackedHarness({
      script: { responses: [completedRemoteJob()] },
    });
    const job: Job = await claimFixtureJob(harness, "worker-unreadable-input");
    const dependencies: DispatcherWorkerDependencies = {
      ...harness.dependencies,
      inputRepository: {
        ...harness.dependencies.inputRepository,
        listForJob: (): Effect.Effect<readonly InputImage[], DatabaseError> =>
          Effect.fail(new DatabaseError({ message: "database is locked" })),
      },
    };
    await Effect.runPromise(
      processClaimedJob(job, harness.reservation, dependencies),
    );
    const settled: Job = await readJob(harness, job.id);
    expect(settled.status).toBe(JobStatus.queued);
    // Nothing reached the engine, so nothing counts against it.
    expect(harness.gatewayCalls.submit).toBe(0);
    expect(harness.poolCalls.failure).toBe(0);
    expect(harness.poolCalls.release).toBe(1);
  });

  test("fails a job whose inputs stay unreadable past the retry budget", async (): Promise<void> => {
    const harness: WorkerHarness = openTrackedHarness({
      maxAttempts: 0,
      script: { responses: [completedRemoteJob()] },
    });
    const job: Job = await claimFixtureJob(harness, "worker-input-exhausted");
    const dependencies: DispatcherWorkerDependencies = {
      ...harness.dependencies,
      inputRepository: {
        ...harness.dependencies.inputRepository,
        listForJob: (): Effect.Effect<readonly InputImage[], DatabaseError> =>
          Effect.succeed([createInputImageFixture(TestIdentifier.image)]),
      },
      inputs: {
        ...harness.dependencies.inputs,
        readBase64: (): Effect.Effect<string, StorageError> =>
          Effect.fail(new StorageError({ message: "the file is gone" })),
      },
    };
    await Effect.runPromise(
      processClaimedJob(job, harness.reservation, dependencies),
    );
    const settled: Job = await readJob(harness, job.id);
    expect(settled.status).toBe(JobStatus.failed);
    expect(settled.errorCode).toBe(DispatcherErrorCode.engine);
    expect(harness.gatewayCalls.submit).toBe(0);
  });
});

describe("dispatcher worker interruption", (): void => {
  test("cancels the remote job when the durable binding is no longer claimable", async (): Promise<void> => {
    const harness: WorkerHarness = openTrackedHarness({
      script: { responses: [completedRemoteJob()] },
    });
    const job: Job = await claimFixtureJob(harness, "worker-not-bindable");
    // Taking the job out of `running` makes bindRemote return none.
    await Effect.runPromise(
      harness.repository.transition({
        changes: {},
        from: JobStatus.running,
        id: job.id,
        to: JobStatus.cancelled,
      }),
    );
    await Effect.runPromise(
      processClaimedJob(job, harness.reservation, harness.dependencies),
    );
    expect(harness.gatewayCalls.submit).toBe(1);
    // Remote work that cannot be bound is cancelled instead of being orphaned.
    expect(harness.gatewayCalls.cancel).toBe(1);
    expect(harness.gatewayCalls.poll).toBe(0);
    expect(harness.poolCalls.release).toBe(1);
  });

  test("asks the engine to cancel once a cancellation was requested", async (): Promise<void> => {
    const harness: WorkerHarness = openTrackedHarness({
      script: {
        responses: [
          {
            error: null,
            id: RemoteJobId,
            result: null,
            status: EngineJobStatus.cancelled,
          },
        ],
      },
    });
    const job: Job = await claimFixtureJob(harness, "worker-cancel-requested");
    await Effect.runPromise(harness.repository.requestCancellation(job.id));
    await Effect.runPromise(
      processClaimedJob(job, harness.reservation, harness.dependencies),
    );
    const settled: Job = await readJob(harness, job.id);
    expect(settled.status).toBe(JobStatus.cancelled);
    // The polling loop routes to cancel, never to poll, once asked to stop.
    expect(harness.gatewayCalls.cancel).toBe(1);
    expect(harness.gatewayCalls.poll).toBe(0);
  });
});
