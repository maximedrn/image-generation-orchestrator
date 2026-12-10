import { describe, expect, test } from "bun:test";
import { EngineJobStatus } from "@app/infrastructure/engine/engine.constants";
import type { EngineJob } from "@app/infrastructure/engine/engine.types";
import {
  StableDiffusionJobKind,
  StableDiffusionJobStatus,
} from "@app/infrastructure/engine/stable-diffusion/stable-diffusion.constants";
import type {
  StableDiffusionJob,
  StableDiffusionJobStatusValue,
} from "@app/infrastructure/engine/stable-diffusion/stable-diffusion.types";
import { StableDiffusionJobSchema } from "@app/infrastructure/engine/stable-diffusion/stable-diffusion.types";
import {
  toEngineImageResult,
  toEngineImageResultSet,
  toEngineJob,
  toEngineJobStatus,
} from "@app/infrastructure/engine/stable-diffusion/stable-diffusion.utils";
import { OutputFormat } from "@app/modules/jobs/job.constants";
import type { JobCreateRequest } from "@app/modules/jobs/job.types";
import {
  TestImagePayload,
  TestRemoteJobId,
} from "@test/fixtures/test.constants";
import { Schema } from "effect";

/** Native job payload satisfying the decoded stable-diffusion.cpp contract. */
const NativeJobFixture: StableDiffusionJob = {
  completed: null,
  created: 1,
  error: null,
  id: TestRemoteJobId.adapter,
  kind: StableDiffusionJobKind.imageGeneration,
  queue_position: 0,
  result: null,
  started: null,
  status: StableDiffusionJobStatus.generating,
};

/** Sampling snapshots paired with single-image and hires batch requests. */
const SamplingFixture = {
  batchProgress: { completed: 19, total: 28 },
  batchRequest: {
    cfgScale: 7,
    count: 2,
    height: 128,
    hires: { steps: 4 },
    model: "default",
    prompt: "a garden",
    steps: 10,
    width: 128,
  } satisfies JobCreateRequest,
  decoding: {
    completed: null,
    pass: 1,
    stage: "decoding",
    total: null,
    unit: null,
  },
  firstPass: 1,
  singleImage: { count: 1, hires: { upscaler: "none" } },
  singleProgress: { completed: 3, total: 6 },
  thirdPass: {
    completed: 3,
    pass: 3,
    stage: "sampling",
    total: 6,
    unit: "steps",
  },
} as const;

describe("stable-diffusion.cpp payload mapping", (): void => {
  test("maps every native status onto the neutral state machine", (): void => {
    const mapped: readonly string[] = [
      StableDiffusionJobStatus.cancelled,
      StableDiffusionJobStatus.completed,
      StableDiffusionJobStatus.failed,
      StableDiffusionJobStatus.generating,
      StableDiffusionJobStatus.queued,
    ].map((status: StableDiffusionJobStatusValue): string =>
      toEngineJobStatus(status),
    );
    expect(mapped).toEqual([
      EngineJobStatus.cancelled,
      EngineJobStatus.succeeded,
      EngineJobStatus.failed,
      EngineJobStatus.running,
      EngineJobStatus.queued,
    ]);
  });

  test("renames the native base64 member to the neutral contract", (): void => {
    expect(
      toEngineImageResult({ b64_json: TestImagePayload.short, index: 3 }),
    ).toEqual({
      base64: TestImagePayload.short,
      index: 3,
    });
  });

  test("keeps a null native result null instead of inventing a set", (): void => {
    expect(toEngineImageResultSet(null)).toBeNull();
  });

  test("maps a completed native job with its decoded images", (): void => {
    const completed: StableDiffusionJob = {
      ...NativeJobFixture,
      result: {
        images: [{ b64_json: TestImagePayload.short, index: 0 }],
        output_format: OutputFormat.png,
      },
      status: StableDiffusionJobStatus.completed,
    };
    const job: EngineJob = toEngineJob(completed);
    expect(job.status).toBe(EngineJobStatus.succeeded);
    expect(job.result?.outputFormat).toBe(OutputFormat.png);
    expect(job.result?.images).toEqual([
      { base64: TestImagePayload.short, index: 0 },
    ]);
  });

  test("passes a native structured error through untouched", (): void => {
    const failed: StableDiffusionJob = {
      ...NativeJobFixture,
      error: { code: "OOM", message: "out of memory" },
      status: StableDiffusionJobStatus.failed,
    };
    const job: EngineJob = toEngineJob(failed);
    expect(job.status).toBe(EngineJobStatus.failed);
    expect(job.error?.code).toBe("OOM");
  });
});

describe("sampling progress mapping", (): void => {
  test("projects a native sampling pass onto the full batch and hires budget", (): void => {
    const job: StableDiffusionJob = Schema.decodeUnknownSync(
      StableDiffusionJobSchema,
    )({
      ...NativeJobFixture,
      progress: SamplingFixture.thirdPass,
    });
    expect(toEngineJob(job, SamplingFixture.batchRequest).progress).toEqual(
      SamplingFixture.batchProgress,
    );
    expect(
      toEngineJob(job, {
        ...SamplingFixture.batchRequest,
        ...SamplingFixture.singleImage,
      }).progress,
    ).toBeUndefined();
  });

  test("uses actual step counts for a single pass and ignores other stages", (): void => {
    const request: JobCreateRequest = {
      ...SamplingFixture.batchRequest,
      ...SamplingFixture.singleImage,
    };
    const job: StableDiffusionJob = Schema.decodeUnknownSync(
      StableDiffusionJobSchema,
    )({
      ...NativeJobFixture,
      progress: {
        ...SamplingFixture.thirdPass,
        pass: SamplingFixture.firstPass,
      },
    });
    expect(toEngineJob(job, request).progress).toEqual(
      SamplingFixture.singleProgress,
    );
    const decoding: StableDiffusionJob = Schema.decodeUnknownSync(
      StableDiffusionJobSchema,
    )({
      ...NativeJobFixture,
      progress: SamplingFixture.decoding,
    });
    expect(toEngineJob(decoding, request).progress).toBeUndefined();
  });

  test("carries the progress an engine reports", (): void => {
    const job: EngineJob = toEngineJob({
      ...NativeJobFixture,
      progress_step: 24,
      progress_steps: 40,
    });
    expect(job.progress).toEqual({ completed: 24, total: 40 });
  });

  test("reports nothing when the engine omits telemetry", (): void => {
    expect(toEngineJob(NativeJobFixture).progress).toBeUndefined();
  });

  test("reports nothing while the total is still unknown", (): void => {
    // A total of zero is "not sampling yet", not "zero percent done".
    const job: EngineJob = toEngineJob({
      ...NativeJobFixture,
      progress_step: 0,
      progress_steps: 0,
    });
    expect(job.progress).toBeUndefined();
  });
});
