import {
  StableDiffusionJobKind,
  StableDiffusionJobStatus,
} from "@app/infrastructure/engine/stable-diffusion/protocol/native.constants";
import type {
  StableDiffusionCapabilities,
  StableDiffusionImageResult,
  StableDiffusionImageResultSet,
  StableDiffusionJob,
  StableDiffusionJobError,
  StableDiffusionJobSubmission,
  StableDiffusionLoraEntry,
  StableDiffusionUpscaler,
} from "@app/infrastructure/engine/stable-diffusion/protocol/native.types";
import { OutputFormat } from "@app/modules/jobs/job.constants";
import { Schema } from "effect";

/** Explicit schema for one native discovered LoRA. */
const StableDiffusionLoraEntrySchema: Schema.Schema<StableDiffusionLoraEntry> =
  Schema.Struct({
    name: Schema.NonEmptyString,
    path: Schema.NonEmptyString,
  });

/** Explicit schema for one native upscaler. */
const StableDiffusionUpscalerSchema: Schema.Schema<StableDiffusionUpscaler> =
  Schema.Struct({ name: Schema.NonEmptyString });

/** Explicit schema for the native capability subset required by readiness. */
const StableDiffusionCapabilitiesSchema: Schema.Schema<StableDiffusionCapabilities> =
  Schema.Struct({
    control_net_models: Schema.optionalWith(
      Schema.Array(Schema.NonEmptyString),
      {
        exact: true,
      },
    ),
    features_by_mode: Schema.optionalWith(
      Schema.Record({
        key: Schema.String,
        value: Schema.Record({ key: Schema.String, value: Schema.Boolean }),
      }),
      { exact: true },
    ),
    generation_model_selection: Schema.optionalWith(Schema.Boolean, {
      exact: true,
    }),
    job_event_stream: Schema.optionalWith(Schema.Boolean, { exact: true }),
    loras: Schema.optionalWith(Schema.Array(StableDiffusionLoraEntrySchema), {
      exact: true,
    }),
    output_formats_by_mode: Schema.Record({
      key: Schema.String,
      value: Schema.Array(Schema.NonEmptyString),
    }),
    samplers: Schema.optionalWith(Schema.Array(Schema.NonEmptyString), {
      exact: true,
    }),
    schedulers: Schema.optionalWith(Schema.Array(Schema.NonEmptyString), {
      exact: true,
    }),
    supported_modes: Schema.Array(Schema.NonEmptyString),
    upscalers: Schema.optionalWith(
      Schema.Array(StableDiffusionUpscalerSchema),
      {
        exact: true,
      },
    ),
  });

/** Explicit schema for one native asynchronous submission. */
const StableDiffusionJobSubmissionSchema: Schema.Schema<StableDiffusionJobSubmission> =
  Schema.Struct({
    created: Schema.Int,
    id: Schema.NonEmptyString,
    kind: Schema.Literal(StableDiffusionJobKind.imageGeneration),
    poll_url: Schema.NonEmptyString,
    status: Schema.Literal(StableDiffusionJobStatus.queued),
  });

/** Explicit schema for one native completed image. */
const StableDiffusionImageResultSchema: Schema.Schema<StableDiffusionImageResult> =
  Schema.Struct({
    b64_json: Schema.NonEmptyString,
    index: Schema.NonNegativeInt,
  });

/** Explicit schema for one native completed image result set. */
const StableDiffusionImageResultSetSchema: Schema.Schema<StableDiffusionImageResultSet> =
  Schema.Struct({
    images: Schema.Array(StableDiffusionImageResultSchema),
    output_format: Schema.Literal(
      OutputFormat.jpeg,
      OutputFormat.png,
      OutputFormat.webp,
    ),
  });

/** Explicit schema for one native structured engine error. */
const StableDiffusionJobErrorSchema: Schema.Schema<StableDiffusionJobError> =
  Schema.Struct({
    code: Schema.NonEmptyString,
    message: Schema.String,
  });

/** Explicit schema for the native asynchronous job payload. */
const StableDiffusionJobSchema: Schema.Schema<StableDiffusionJob> =
  Schema.Struct({
    completed: Schema.NullOr(Schema.Int),
    created: Schema.Int,
    error: Schema.NullOr(StableDiffusionJobErrorSchema),
    id: Schema.NonEmptyString,
    kind: Schema.Literal(StableDiffusionJobKind.imageGeneration),
    progress: Schema.optionalWith(
      Schema.Struct({
        completed: Schema.NullOr(Schema.NonNegativeInt),
        pass: Schema.NonNegativeInt,
        stage: Schema.String,
        total: Schema.NullOr(Schema.NonNegativeInt),
        unit: Schema.NullOr(Schema.String),
      }),
      { exact: true },
    ),
    progress_step: Schema.optionalWith(Schema.NonNegativeInt, { exact: true }),
    progress_steps: Schema.optionalWith(Schema.NonNegativeInt, { exact: true }),
    queue_position: Schema.NonNegativeInt,
    result: Schema.NullOr(StableDiffusionImageResultSetSchema),
    started: Schema.NullOr(Schema.Int),
    status: Schema.Literal(
      StableDiffusionJobStatus.cancelled,
      StableDiffusionJobStatus.completed,
      StableDiffusionJobStatus.failed,
      StableDiffusionJobStatus.generating,
      StableDiffusionJobStatus.queued,
    ),
  });

export {
  StableDiffusionCapabilitiesSchema,
  StableDiffusionImageResultSchema,
  StableDiffusionImageResultSetSchema,
  StableDiffusionJobErrorSchema,
  StableDiffusionJobSchema,
  StableDiffusionJobSubmissionSchema,
  StableDiffusionLoraEntrySchema,
  StableDiffusionUpscalerSchema,
};
