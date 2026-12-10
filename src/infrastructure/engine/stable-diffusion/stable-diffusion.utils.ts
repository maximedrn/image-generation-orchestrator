import {
  EngineFeature,
  EngineJobStatus,
} from "@app/infrastructure/engine/engine.constants";
import type {
  EngineCapabilities,
  EngineFeatureValue,
  EngineImageResult,
  EngineImageResultSet,
  EngineJob,
  EngineJobStatusValue,
  EngineLora,
} from "@app/infrastructure/engine/engine.types";
import {
  StableDiffusionFeature,
  StableDiffusionJobKind,
  StableDiffusionJobStatus,
} from "@app/infrastructure/engine/stable-diffusion/stable-diffusion.constants";
import type {
  StableDiffusionCapabilities,
  StableDiffusionImageResult,
  StableDiffusionImageResultSet,
  StableDiffusionJob,
  StableDiffusionJobProgress,
  StableDiffusionJobStatusValue,
  StableDiffusionLoraEntry,
  StableDiffusionUpscaler,
} from "@app/infrastructure/engine/stable-diffusion/stable-diffusion.types";
import { OutputFormat } from "@app/modules/jobs/job.constants";
import type {
  JobCreateRequest,
  OutputFormatValue,
} from "@app/modules/jobs/job.types";
import { Option } from "effect";

/**
 * Native feature flag to provider-neutral capability.
 *
 * The engine names its flags after the request fields they unlock, so this is
 * the one place where those two vocabularies are tied together.
 */
const EngineFeatureByNativeFlag: Readonly<Record<string, EngineFeatureValue>> =
  {
    [StableDiffusionFeature.controlImage]: EngineFeature.controlNet,
    [StableDiffusionFeature.controlImages]: EngineFeature.multiControlNet,
    [StableDiffusionFeature.hires]: EngineFeature.hires,
    [StableDiffusionFeature.initImage]: EngineFeature.imageToImage,
    [StableDiffusionFeature.ipAdapterImage]: EngineFeature.ipAdapter,
    [StableDiffusionFeature.lora]: EngineFeature.lora,
    [StableDiffusionFeature.maskImage]: EngineFeature.inpaint,
    [StableDiffusionFeature.refImages]: EngineFeature.referenceImages,
  };

/**
 * Reads the output formats the engine can produce for an image generation.
 *
 * @param {StableDiffusionCapabilities} capabilities - Decoded native payload.
 * @returns {readonly OutputFormatValue[]} Formats the public contract also has.
 */
const toEngineOutputFormats = (
  capabilities: StableDiffusionCapabilities,
): readonly OutputFormatValue[] => {
  const supportedFormats: ReadonlySet<string> = new Set<string>([
    OutputFormat.jpeg,
    OutputFormat.png,
    OutputFormat.webp,
  ]);
  return (
    capabilities.output_formats_by_mode[
      StableDiffusionJobKind.imageGeneration
    ] ?? []
  ).filter((format: string): format is OutputFormatValue =>
    supportedFormats.has(format),
  );
};

/**
 * Translates the native feature flags of the image mode.
 *
 * The native payload is a map of flag name to whether this build was launched
 * with it, not a list of the enabled ones -- so this reads the map's own keys
 * rather than trusting an enumeration the engine never sends. Unset and
 * unrecognized flags are both dropped rather than surfaced: an unset flag
 * names a request field this engine cannot serve, and an unrecognized one
 * names a request field the platform does not expose, so nothing could ask
 * for either.
 *
 * @param {StableDiffusionCapabilities} capabilities - Decoded native payload.
 * @returns {readonly EngineFeatureValue[]} Provider-neutral capabilities.
 */
const toEngineFeatures = (
  capabilities: StableDiffusionCapabilities,
): readonly EngineFeatureValue[] =>
  Object.entries(
    capabilities.features_by_mode?.[StableDiffusionJobKind.imageGeneration] ??
      {},
  )
    .filter(([, enabled]: readonly [string, boolean]): boolean => enabled)
    .map(([flag]: readonly [string, boolean]): string => flag)
    .filter(
      (flag: string): boolean =>
        flag !== StableDiffusionFeature.controlImages ||
        Boolean(capabilities.control_net_models?.length),
    )
    .flatMap((flag: string): readonly EngineFeatureValue[] =>
      Option.match(Option.fromNullable(EngineFeatureByNativeFlag[flag]), {
        onNone: (): readonly EngineFeatureValue[] => [],
        onSome: (
          feature: EngineFeatureValue,
        ): readonly EngineFeatureValue[] => [feature],
      }),
    );

/**
 * Maps native engine capabilities to the provider-neutral port contract.
 *
 * @param {StableDiffusionCapabilities} capabilities - Decoded native payload.
 * @return {EngineCapabilities} Provider-neutral capabilities.
 */
const toEngineCapabilities = (
  capabilities: StableDiffusionCapabilities,
): EngineCapabilities => {
  const features: readonly EngineFeatureValue[] =
    toEngineFeatures(capabilities);
  return {
    controlNetModels: features.includes(EngineFeature.multiControlNet)
      ? [...new Set(capabilities.control_net_models)]
      : [],
    features,
    loras: (capabilities.loras ?? []).map(
      (lora: StableDiffusionLoraEntry): EngineLora => ({
        name: lora.name,
        path: lora.path,
      }),
    ),
    outputFormats: toEngineOutputFormats(capabilities),
    samplers: capabilities.samplers ?? [],
    schedulers: capabilities.schedulers ?? [],
    supportsImageGeneration: capabilities.supported_modes.includes(
      StableDiffusionJobKind.imageGeneration,
    ),
    upscalers: (capabilities.upscalers ?? []).map(
      (upscaler: StableDiffusionUpscaler): string => upscaler.name,
    ),
  };
};

/**
 * Maps one native asynchronous status to the provider-neutral state machine.
 *
 * @param {StableDiffusionJobStatusValue} status - Decoded native status.
 * @returns {EngineJobStatusValue} Provider-neutral engine status.
 */
const toEngineJobStatus = (
  status: StableDiffusionJobStatusValue,
): EngineJobStatusValue => {
  switch (status) {
    case StableDiffusionJobStatus.cancelled:
      return EngineJobStatus.cancelled;
    case StableDiffusionJobStatus.completed:
      return EngineJobStatus.succeeded;
    case StableDiffusionJobStatus.failed:
      return EngineJobStatus.failed;
    case StableDiffusionJobStatus.generating:
      return EngineJobStatus.running;
    default:
      return EngineJobStatus.queued;
  }
};

/**
 * Maps one native image result to the provider-neutral representation.
 *
 * @param {StableDiffusionImageResult} image - Decoded native image.
 * @returns {EngineImageResult} Provider-neutral image result.
 */
const toEngineImageResult = (
  image: StableDiffusionImageResult,
): EngineImageResult => ({ base64: image.b64_json, index: image.index });

/**
 * Maps a nullable native image result set to the provider-neutral representation.
 *
 * @param {StableDiffusionImageResultSet | null} result - Native result set.
 * @returns {EngineImageResultSet | null} Provider-neutral result set.
 */
const toEngineImageResultSet = (
  result: StableDiffusionImageResultSet | null,
): EngineImageResultSet | null =>
  Option.getOrNull(
    Option.map(
      Option.fromNullable(result),
      (present: StableDiffusionImageResultSet): EngineImageResultSet => ({
        images: present.images.map(
          (image: StableDiffusionImageResult): EngineImageResult =>
            toEngineImageResult(image),
        ),
        outputFormat: present.output_format,
      }),
    ),
  );

/** Native sampling telemetry and pass ordering. */
const SamplingProgress = {
  basePassCount: 1,
  hiresPassCount: 2,
  noSteps: 0,
  stage: "sampling",
  unit: "steps",
  upscalerDisabled: "none",
} as const;

/** Optional whole-job counters spread into the engine job. */
type EngineJobProgressFields = Pick<EngineJob, "progress">;

/**
 * Estimates whole-job progress from the current sampling pass.
 *
 * The engine samples the base image and its optional hires pass before starting
 * the next image. Use the requested budget to weight each pass so the overall
 * denominator remains stable when a scheduler runs fewer steps than requested.
 *
 * @param {StableDiffusionJobProgress} snapshot - Native stage telemetry.
 * @param {JobCreateRequest} request - Original request with the planned passes.
 * @return {EngineJobProgressFields} Sampling progress when available.
 */
const estimateSamplingProgress = (
  snapshot: StableDiffusionJobProgress,
  request: JobCreateRequest,
): EngineJobProgressFields => {
  const total: number = snapshot.total ?? SamplingProgress.noSteps;
  if (
    snapshot.stage !== SamplingProgress.stage ||
    snapshot.unit !== SamplingProgress.unit ||
    snapshot.pass < SamplingProgress.basePassCount ||
    total <= SamplingProgress.noSteps
  ) {
    return {};
  }
  const hiresSteps: number =
    request.hires &&
    request.hires.upscaler !== SamplingProgress.upscalerDisabled
      ? (request.hires.steps ?? request.steps)
      : SamplingProgress.noSteps;
  const passesPerImage: number =
    hiresSteps > SamplingProgress.noSteps
      ? SamplingProgress.hiresPassCount
      : SamplingProgress.basePassCount;
  const passIndex: number = snapshot.pass - SamplingProgress.basePassCount;
  const imageIndex: number = Math.floor(passIndex / passesPerImage);
  if (imageIndex >= request.count) {
    return {};
  }
  const currentSteps: number = Math.min(
    snapshot.completed ?? SamplingProgress.noSteps,
    total,
  );
  if (request.count * passesPerImage === SamplingProgress.basePassCount) {
    return { progress: { completed: currentSteps, total } };
  }
  const hiresPass: boolean =
    passIndex % passesPerImage === SamplingProgress.basePassCount;
  const stepsPerImage: number = request.steps + hiresSteps;
  const previousPassSteps: number = hiresPass
    ? request.steps
    : SamplingProgress.noSteps;
  const passBudget: number = hiresPass ? hiresSteps : request.steps;
  return {
    progress: {
      completed:
        imageIndex * stepsPerImage +
        previousPassSteps +
        Math.floor((currentSteps * passBudget) / total),
      total: request.count * stepsPerImage,
    },
  };
};

/**
 * Reads legacy counters or estimates progress from the native sampling pass.
 *
 * @param {StableDiffusionJob} job - Decoded native job.
 * @param {JobCreateRequest | undefined} request - Plan for the sampling passes.
 * @return {EngineJobProgressFields} Optional whole-job counters.
 */
const toEngineJobProgress = (
  job: StableDiffusionJob,
  request?: JobCreateRequest,
): EngineJobProgressFields => {
  const total: number = job.progress_steps ?? SamplingProgress.noSteps;
  if (total > SamplingProgress.noSteps) {
    return {
      progress: {
        completed: job.progress_step ?? SamplingProgress.noSteps,
        total,
      },
    };
  }
  return job.progress && request
    ? estimateSamplingProgress(job.progress, request)
    : {};
};

/**
 * Maps one decoded stable-diffusion.cpp job to the provider-neutral engine port.
 *
 * @param {StableDiffusionJob} job - Decoded native job.
 * @param {JobCreateRequest | undefined} request - Plan for the sampling passes.
 * @return {EngineJob} Provider-neutral engine job.
 */
const toEngineJob = (
  job: StableDiffusionJob,
  request?: JobCreateRequest,
): EngineJob => ({
  error: job.error,
  id: job.id,
  ...toEngineJobProgress(job, request),
  result: toEngineImageResultSet(job.result),
  status: toEngineJobStatus(job.status),
});

export {
  EngineFeatureByNativeFlag,
  toEngineCapabilities,
  toEngineFeatures,
  toEngineImageResult,
  toEngineImageResultSet,
  toEngineJob,
  toEngineJobProgress,
  toEngineJobStatus,
  toEngineOutputFormats,
};
