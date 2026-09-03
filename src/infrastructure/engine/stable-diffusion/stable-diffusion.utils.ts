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
  EngineJobProgress,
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
  StableDiffusionJobStatusValue,
  StableDiffusionLoraEntry,
  StableDiffusionUpscaler,
} from "@app/infrastructure/engine/stable-diffusion/stable-diffusion.types";
import { OutputFormat } from "@app/modules/jobs/job.constants";
import type { OutputFormatValue } from "@app/modules/jobs/job.types";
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
 * @returns {EngineCapabilities} Provider-neutral capabilities.
 */
const toEngineCapabilities = (
  capabilities: StableDiffusionCapabilities,
): EngineCapabilities => ({
  features: toEngineFeatures(capabilities),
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
});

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

/**
 * Reads the sampling progress an engine reports, when it reports one.
 *
 * An engine built without the progress patch omits both fields, and one that
 * has not started sampling announces a total of zero. Neither is progress, so
 * both yield an absent value rather than a misleading zero percent.
 *
 * @param {StableDiffusionJob} job - Decoded native job.
 * @returns {{ progress?: EngineJobProgress }} Progress patch, possibly empty.
 */
const toEngineJobProgress = (
  job: StableDiffusionJob,
): { progress?: EngineJobProgress } => {
  const total: number = job.progress_steps ?? 0;
  return total > 0
    ? { progress: { completed: job.progress_step ?? 0, total } }
    : {};
};

/**
 * Maps one decoded stable-diffusion.cpp job to the provider-neutral engine port.
 *
 * @param {StableDiffusionJob} job - Decoded native job.
 * @returns {EngineJob} Provider-neutral engine job.
 */
const toEngineJob = (job: StableDiffusionJob): EngineJob => ({
  error: job.error,
  id: job.id,
  ...toEngineJobProgress(job),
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
