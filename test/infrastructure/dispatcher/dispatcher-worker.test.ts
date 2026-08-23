import { afterEach, describe, expect, test } from "bun:test";
import {
  DispatcherErrorCode,
  DispatcherErrorMessage,
} from "@app/infrastructure/dispatcher/dispatcher.constants";
import { processClaimedJob } from "@app/infrastructure/dispatcher/stages/dispatcher-worker.service";
import { EngineJobStatus } from "@app/infrastructure/engine/engine.constants";
import type { EngineJob } from "@app/infrastructure/engine/engine.types";
import { JobStatus, OutputFormat } from "@app/modules/jobs/job.constants";
import type { Job, JobResult } from "@app/modules/jobs/job.types";
import {
  claimFixtureJob,
  closeTrackedHarnesses,
  completedRemoteJob,
  openTrackedHarness,
  RemoteJobId,
  readJob,
  type WorkerHarness,
} from "@test/fixtures/dispatcher-worker.fixture";
import { TestImagePayload } from "@test/fixtures/test.constants";
import { Effect } from "effect";

/** Remote job still generating, forcing one more polling iteration. */
const RunningRemoteJob: EngineJob = {
  error: null,
  id: RemoteJobId,
  result: null,
  status: EngineJobStatus.running,
};

afterEach(closeTrackedHarnesses);

describe("dispatcher worker lifecycle", (): void => {
  test("persists results and succeeds a completed generation", async (): Promise<void> => {
    const harness: WorkerHarness = openTrackedHarness({
      script: { responses: [RunningRemoteJob, completedRemoteJob()] },
    });
    const job: Job = await claimFixtureJob(harness, "worker-success");
    await Effect.runPromise(
      processClaimedJob(job, harness.reservation, harness.dependencies),
    );
    const settled: Job = await readJob(harness, job.id);
    const results: readonly JobResult[] = await Effect.runPromise(
      harness.repository.listResults(job.id),
    );
    expect(settled.status).toBe(JobStatus.succeeded);
    expect(settled.remoteJobId).toBeUndefined();
    expect(results).toHaveLength(1);
    expect(results[0]?.mimeType).toBe(`image/${OutputFormat.png}`);
    expect(harness.written).toHaveLength(1);
    // Two polls: one still generating, one terminal.
    expect(harness.gatewayCalls.poll).toBe(2);
    expect(harness.poolCalls.release).toBe(1);
  });

  test("records the upstream error code when the engine reports a failure", async (): Promise<void> => {
    const harness: WorkerHarness = openTrackedHarness({
      script: {
        responses: [
          {
            error: { code: "OUT_OF_MEMORY", message: "vram exhausted" },
            id: RemoteJobId,
            result: null,
            status: EngineJobStatus.failed,
          },
        ],
      },
    });
    const job: Job = await claimFixtureJob(harness, "worker-remote-failure");
    await Effect.runPromise(
      processClaimedJob(job, harness.reservation, harness.dependencies),
    );
    const settled: Job = await readJob(harness, job.id);
    expect(settled.status).toBe(JobStatus.failed);
    expect(settled.errorCode).toBe("OUT_OF_MEMORY");
    expect(settled.errorMessage).toBe("vram exhausted");
  });

  test("falls back to a stable code when the engine failure carries none", async (): Promise<void> => {
    const harness: WorkerHarness = openTrackedHarness({
      script: {
        responses: [
          {
            error: null,
            id: RemoteJobId,
            result: null,
            status: EngineJobStatus.failed,
          },
        ],
      },
    });
    const job: Job = await claimFixtureJob(harness, "worker-bare-failure");
    await Effect.runPromise(
      processClaimedJob(job, harness.reservation, harness.dependencies),
    );
    const settled: Job = await readJob(harness, job.id);
    expect(settled.errorCode).toBe(DispatcherErrorCode.remote);
    expect(settled.errorMessage).toBe(DispatcherErrorMessage.remoteFailed);
  });

  test("cancels the durable job when the engine reports a cancellation", async (): Promise<void> => {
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
    const job: Job = await claimFixtureJob(harness, "worker-cancelled");
    await Effect.runPromise(
      processClaimedJob(job, harness.reservation, harness.dependencies),
    );
    const settled: Job = await readJob(harness, job.id);
    expect(settled.status).toBe(JobStatus.cancelled);
  });

  test("fails the job when a completed generation carries no image", async (): Promise<void> => {
    const harness: WorkerHarness = openTrackedHarness({
      script: {
        responses: [
          {
            error: null,
            id: RemoteJobId,
            result: { images: [], outputFormat: OutputFormat.png },
            status: EngineJobStatus.succeeded,
          },
        ],
      },
    });
    const job: Job = await claimFixtureJob(harness, "worker-empty-result");
    await Effect.runPromise(
      processClaimedJob(job, harness.reservation, harness.dependencies),
    );
    const settled: Job = await readJob(harness, job.id);
    expect(settled.status).toBe(JobStatus.failed);
    expect(settled.errorCode).toBe(DispatcherErrorCode.storage);
  });

  test("cleans up partial files when a result batch cannot be written", async (): Promise<void> => {
    const harness: WorkerHarness = openTrackedHarness({
      failStorageFromIndex: 1,
      script: {
        responses: [
          {
            error: null,
            id: RemoteJobId,
            result: {
              images: [
                { base64: TestImagePayload.short, index: 0 },
                { base64: TestImagePayload.short, index: 1 },
              ],
              outputFormat: OutputFormat.png,
            },
            status: EngineJobStatus.succeeded,
          },
        ],
      },
    });
    const job: Job = await claimFixtureJob(harness, "worker-storage-failure");
    await Effect.runPromise(
      processClaimedJob(job, harness.reservation, harness.dependencies),
    );
    const settled: Job = await readJob(harness, job.id);
    const results: readonly JobResult[] = await Effect.runPromise(
      harness.repository.listResults(job.id),
    );
    expect(settled.status).toBe(JobStatus.failed);
    expect(settled.errorCode).toBe(DispatcherErrorCode.storage);
    expect(settled.errorMessage).toBe(DispatcherErrorMessage.storageFailed);
    // The image written before the failure must not survive as an orphan.
    expect(harness.written).toHaveLength(0);
    expect(results).toHaveLength(0);
  });
});
