import {
  type StableDiffusionHttp,
  StableDiffusionJobKind,
  StableDiffusionJobStatus,
} from "@app/infrastructure/engine/stable-diffusion/stable-diffusion.constants";
import { OutputFormat } from "@app/modules/jobs/job.constants";
import type { OutputFormatValue } from "@app/modules/jobs/job.types";
import { Schema } from "effect";

/** One native LoRA entry, referenced by the path the engine resolves. */
interface StableDiffusionLora {
  readonly multiplier: number;
  readonly path: string;
}

/** Native classifier-free guidance scales. */
interface StableDiffusionGuidance {
  readonly distilled_guidance?: number;
  readonly img_cfg?: number;
  readonly txt_cfg: number;
}

/** Native sampling parameters, everything beyond the step count optional. */
interface StableDiffusionSampleParams {
  readonly eta?: number;
  readonly guidance: StableDiffusionGuidance;
  readonly sample_method?: string;
  readonly sample_steps: number;
  readonly scheduler?: string;
}

/** Native second sampling pass run at a larger resolution. */
interface StableDiffusionHires {
  readonly denoising_strength?: number;
  readonly enabled: boolean;
  readonly scale?: number;
  readonly steps?: number;
  readonly upscaler?: string;
}

/** One named native ControlNet guide. */
interface StableDiffusionControlGuide {
  readonly image: string;
  readonly model: string;
  readonly prompt_priority?: boolean;
  readonly strength: number;
}

/**
 * Native stable-diffusion.cpp image generation request used by the adapter.
 *
 * Every optional field is omitted rather than sent empty when the caller did
 * not ask for it, so the engine keeps applying its own defaults.
 */
interface StableDiffusionImageGenerationRequest {
  readonly batch_count: number;
  readonly clip_skip?: number;
  readonly control_image?: string;
  readonly control_strength?: number;
  readonly controls?: readonly StableDiffusionControlGuide[];
  readonly height: number;
  readonly hires?: StableDiffusionHires;
  readonly init_image?: string;
  readonly ip_adapter_image?: string;
  readonly ip_adapter_strength?: number;
  readonly lora?: readonly StableDiffusionLora[];
  readonly mask_image?: string;
  readonly negative_prompt: string;
  readonly output_format: OutputFormatValue;
  readonly prompt: string;
  readonly ref_images?: readonly string[];
  readonly sample_params: StableDiffusionSampleParams;
  readonly seed: number;
  readonly strength?: number;
  readonly width: number;
}

/** One native LoRA the engine discovered in its LoRA directory. */
interface StableDiffusionLoraEntry {
  readonly name: string;
  readonly path: string;
}

/** One native upscaler the engine can run during a hires pass. */
interface StableDiffusionUpscaler {
  readonly name: string;
}

/**
 * Native stable-diffusion.cpp capability subset required by the platform.
 *
 * Everything but the two mode maps is optional: an engine built before these
 * fields existed still has to pass readiness, and an absent list simply means
 * the platform publishes nothing selectable for it.
 */
interface StableDiffusionCapabilities {
  readonly control_net_models?: readonly string[];
  // Keyed by native flag name, valued by whether this build was launched with
  // it -- not an array of the enabled names. Confirmed against a real engine:
  // the same object also carries flags this adapter has no mapping for
  // (`cache`, `cancel_generating`, `cancel_queued`, `vae_tiling`), which is
  // why the consumer filters on truthiness rather than trusting every key.
  readonly features_by_mode?: Readonly<
    Record<string, Readonly<Record<string, boolean>>>
  >;
  readonly loras?: readonly StableDiffusionLoraEntry[];
  readonly output_formats_by_mode: Readonly<Record<string, readonly string[]>>;
  readonly samplers?: readonly string[];
  readonly schedulers?: readonly string[];
  readonly supported_modes: readonly string[];
  readonly upscalers?: readonly StableDiffusionUpscaler[];
}

/** Native asynchronous image submission response. */
interface StableDiffusionJobSubmission {
  readonly created: number;
  readonly id: string;
  readonly kind: StableDiffusionJobKindValue;
  readonly poll_url: string;
  readonly status: typeof StableDiffusionJobStatus.queued;
}

/** One native base64 image returned by stable-diffusion.cpp. */
interface StableDiffusionImageResult {
  readonly b64_json: string;
  readonly index: number;
}

/** Native completed image result payload. */
interface StableDiffusionImageResultSet {
  readonly images: readonly StableDiffusionImageResult[];
  readonly output_format: OutputFormatValue;
}

/** Native structured stable-diffusion.cpp error. */
interface StableDiffusionJobError {
  readonly code: string;
  readonly message: string;
}

/** Native telemetry for the current stage and most recent sampling pass. */
interface StableDiffusionJobProgress {
  readonly completed: number | null;
  readonly pass: number;
  readonly stage: string;
  readonly total: number | null;
  readonly unit: string | null;
}

/** Native asynchronous stable-diffusion.cpp job representation. */
interface StableDiffusionJob {
  readonly completed: number | null;
  readonly created: number;
  readonly error: StableDiffusionJobError | null;
  readonly id: string;
  readonly kind: StableDiffusionJobKindValue;
  readonly progress?: StableDiffusionJobProgress;
  readonly progress_step?: number;
  readonly progress_steps?: number;
  readonly queue_position: number;
  readonly result: StableDiffusionImageResultSet | null;
  readonly started: number | null;
  readonly status: StableDiffusionJobStatusValue;
}

/** Supported adapter HTTP method literal union. */
type StableDiffusionHttpMethod =
  | typeof StableDiffusionHttp.methodGet
  | typeof StableDiffusionHttp.methodPost;

/** Native asynchronous job status literal union. */
type StableDiffusionJobStatusValue =
  (typeof StableDiffusionJobStatus)[keyof typeof StableDiffusionJobStatus];

/** Native job kind literal union consumed by this adapter. */
type StableDiffusionJobKindValue =
  (typeof StableDiffusionJobKind)[keyof typeof StableDiffusionJobKind];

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

export type {
  StableDiffusionCapabilities,
  StableDiffusionControlGuide,
  StableDiffusionGuidance,
  StableDiffusionHires,
  StableDiffusionHttpMethod,
  StableDiffusionImageGenerationRequest,
  StableDiffusionImageResult,
  StableDiffusionImageResultSet,
  StableDiffusionJob,
  StableDiffusionJobError,
  StableDiffusionJobKindValue,
  StableDiffusionJobProgress,
  StableDiffusionJobStatusValue,
  StableDiffusionJobSubmission,
  StableDiffusionLora,
  StableDiffusionLoraEntry,
  StableDiffusionSampleParams,
  StableDiffusionUpscaler,
};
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
