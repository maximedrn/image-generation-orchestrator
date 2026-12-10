import { ModelFeature } from "@app/core/config/config.constants";
import type {
  ModelConfig,
  ModelFeatureValue,
  PlatformConfig,
} from "@app/core/config/config.types";
import { InvalidRequestError } from "@app/core/errors/error.types";
import { JobMessage, JobMode } from "@app/modules/jobs/job.constants";
import type { JobCreateRequest } from "@app/modules/jobs/job.types";
import { jobMode } from "@app/modules/jobs/job.utils";
import { Effect, Option } from "effect";

/**
 * Names one capability only when the request actually carries the field.
 *
 * @param {unknown} field - Optional request field the capability belongs to.
 * @param {ModelFeatureValue} feature - Capability that field requires.
 * @returns {readonly ModelFeatureValue[]} Singleton, or nothing.
 */
const featureWhenPresent = (
  field: unknown,
  feature: ModelFeatureValue,
): readonly ModelFeatureValue[] =>
  Option.match(Option.fromNullable(field), {
    onNone: (): readonly ModelFeatureValue[] => [],
    onSome: (): readonly ModelFeatureValue[] => [feature],
  });

/**
 * Lists the capabilities the requested conditioning mode needs.
 *
 * Inpainting needs both: the engine takes the region to repaint as a mask over
 * an init image, so it exercises the image-to-image path as well.
 *
 * @param {JobCreateRequest} request - Schema-valid request.
 * @returns {readonly ModelFeatureValue[]} Capabilities the mode requires.
 */
const modeFeatures = (
  request: JobCreateRequest,
): readonly ModelFeatureValue[] => {
  switch (jobMode(request)) {
    case JobMode.imageToImage:
      return [ModelFeature.imageToImage];
    case JobMode.inpaint:
      return [ModelFeature.imageToImage, ModelFeature.inpaint];
    default:
      return [];
  }
};

/**
 * Lists every capability a request needs from the model it targets.
 *
 * @param {JobCreateRequest} request - Schema-valid request.
 * @returns {readonly ModelFeatureValue[]} Required capabilities, without duplicates.
 */
const requiredFeatures = (
  request: JobCreateRequest,
): readonly ModelFeatureValue[] => [
  ...new Set<ModelFeatureValue>([
    ...modeFeatures(request),
    ...featureWhenPresent(request.controlNet, ModelFeature.controlNet),
    ...featureWhenPresent(request.controlNets, ModelFeature.multiControlNet),
    ...featureWhenPresent(request.hires, ModelFeature.hires),
    ...featureWhenPresent(request.ipAdapter, ModelFeature.ipAdapter),
    ...((request.loras ?? []).length === 0 ? [] : [ModelFeature.lora]),
    ...((request.referenceImages ?? []).length === 0
      ? []
      : [ModelFeature.referenceImages]),
  ]),
];

/**
 * Validates that the target model declares every capability the request uses.
 *
 * Checked against the deployment rather than against a live engine probe: the
 * answer must be the same whether or not an engine has been reachable yet, so
 * that a caller never sees a request accepted once and refused the next time.
 *
 * @param {JobCreateRequest} request - Schema-valid request.
 * @param {PlatformConfig} config - Runtime model registry.
 * @returns {Effect.Effect<void, InvalidRequestError>} Capability validation effect.
 */
const validateFeatures = (
  request: JobCreateRequest,
  config: PlatformConfig,
): Effect.Effect<void, InvalidRequestError> => {
  const model: ModelConfig | undefined = config.models[request.model];
  const declared: ReadonlySet<ModelFeatureValue> = new Set(
    model?.features ?? [],
  );
  const missing: readonly ModelFeatureValue[] = requiredFeatures(
    request,
  ).filter((feature: ModelFeatureValue): boolean => !declared.has(feature));
  return missing.length === 0
    ? Effect.void
    : Effect.fail(
        new InvalidRequestError({
          message: `${JobMessage.unsupportedFeature} ${missing.join(", ")}: ${request.model}`,
        }),
      );
};

export { featureWhenPresent, modeFeatures, requiredFeatures, validateFeatures };
