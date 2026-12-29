import {
  ModelAssetFile,
  ModelFamily,
  ModelFeature,
} from "@app/core/config/config.constants";
import type {
  EngineConfig,
  ModelConfig,
  ModelFeatureValue,
  PlatformConfig,
} from "@app/core/config/config.types";
import type { ModelAsset } from "@app/core/config/schema/model-assets.schema";
import { sdxlControlSuffix } from "@app/infrastructure/engine/catalog/control-net.mapping";
import type {
  EngineCapabilities,
  EngineFeatureValue,
  EngineLora,
} from "@app/infrastructure/engine/engine.types";
import type { ModelLora, ModelView } from "@app/modules/models/model.types";
import { Option } from "effect";

/** Capabilities cached per engine identifier. */
type CatalogState = ReadonlyMap<string, EngineCapabilities>;

/**
 * Lists the engines a model alias is assigned to.
 *
 * @param {PlatformConfig} config - Runtime engine registry.
 * @param {string} model - Public model alias.
 * @returns {readonly EngineConfig[]} Engines serving the alias.
 */
const enginesForModel = (
  config: PlatformConfig,
  model: string,
): readonly EngineConfig[] =>
  config.engines.filter((engine: EngineConfig): boolean =>
    engine.models.includes(model),
  );

/**
 * Reads what a model alias currently offers, from any engine that answered.
 *
 * Every engine assigned to one alias is a replica of the same loaded weights,
 * so the first cached answer describes all of them. A divergence is a
 * deployment mistake, which the readiness probe reports separately.
 *
 * @param {PlatformConfig} config - Runtime engine registry.
 * @param {CatalogState} state - Cached engine capabilities.
 * @param {string} model - Public model alias.
 * @returns {Option.Option<EngineCapabilities>} Capabilities, when one is known.
 */
const capabilitiesForModel = (
  config: PlatformConfig,
  state: CatalogState,
  model: string,
): Option.Option<EngineCapabilities> =>
  Option.fromNullable(
    enginesForModel(config, model)
      .map((engine: EngineConfig): EngineCapabilities | undefined =>
        state.get(engine.id),
      )
      .find(
        (capabilities: EngineCapabilities | undefined): boolean =>
          capabilities?.supportsImageGeneration ?? false,
      ),
  );

/**
 * Exposes logical guide names for the checkpoint family.
 * @param {ModelConfig} model - Public model configuration.
 * @param {ModelAsset | undefined} checkpoint - Physical model weights.
 * @param {readonly string[]} assets - Physical ControlNet identifiers.
 * @return {readonly string[]} Guide identifiers accepted by this model.
 */
const controlNetNames = (
  model: ModelConfig,
  checkpoint: ModelAsset | undefined,
  assets: readonly string[],
): readonly string[] => {
  const xl: boolean = model.family === ModelFamily.sdxl;
  const suffix: string = sdxlControlSuffix(checkpoint);
  return assets.flatMap((id: string): readonly string[] => {
    if (xl) {
      return id.endsWith(suffix)
        ? [id.slice(ModelAssetFile.nameStart, -suffix.length)]
        : [];
    }
    return id.endsWith(ModelAssetFile.sdxlSuffix) ||
      id.endsWith(ModelAssetFile.sdxlMixedSuffix)
      ? []
      : [id];
  });
};

/**
 * Builds the public view of one model alias.
 *
 * @param {PlatformConfig} config - Runtime limits and engine registry.
 * @param {CatalogState} state - Cached engine capabilities.
 * @param {string} id - Public model alias.
 * @param {ModelConfig} model - Declared bounds and capabilities of the alias.
 * @returns {ModelView} Public catalog entry.
 */
const toModelView = (
  config: PlatformConfig,
  state: CatalogState,
  id: string,
  model: ModelConfig,
): ModelView => {
  const capabilities: Option.Option<EngineCapabilities> = capabilitiesForModel(
    config,
    state,
    id,
  );
  const known: EngineCapabilities | undefined =
    Option.getOrUndefined(capabilities);
  return {
    available: Option.isSome(capabilities),
    controlNetModels: model.features.includes(ModelFeature.multiControlNet)
      ? controlNetNames(
          model,
          config.modelSource.assets?.checkpoints[id],
          known?.controlNetModels ?? [],
        )
      : [],
    features: model.features,
    id,
    loras: (known?.loras ?? []).map(
      (lora: EngineLora): ModelLora => ({ name: lora.name }),
    ),
    maxHeight: Math.min(config.limits.maxHeight, model.maxHeight),
    maxWidth: Math.min(config.limits.maxWidth, model.maxWidth),
    outputFormats: known?.outputFormats ?? [],
    samplers: known?.samplers ?? [],
    schedulers: known?.schedulers ?? [],
    upscalers: known?.upscalers ?? [],
  };
};

/**
 * Builds the public catalog of every configured model alias.
 *
 * @param {PlatformConfig} config - Runtime limits and engine registry.
 * @param {CatalogState} state - Cached engine capabilities.
 * @returns {readonly ModelView[]} Catalog in stable alias order.
 */
const toModelViews = (
  config: PlatformConfig,
  state: CatalogState,
): readonly ModelView[] =>
  Object.entries(config.models)
    .toSorted(
      (
        [left]: readonly [string, ModelConfig],
        [right]: readonly [string, ModelConfig],
      ): number => left.localeCompare(right),
    )
    .map(
      ([id, model]: readonly [string, ModelConfig]): ModelView =>
        toModelView(config, state, id, model),
    );

/**
 * Lists the declared capabilities an engine does not report.
 *
 * An engine started without the weights its aliases promise will reject those
 * requests itself, long after the platform accepted them. Reporting the gap at
 * readiness turns a per-job failure into one startup warning.
 *
 * @param {PlatformConfig} config - Runtime model registry.
 * @param {EngineConfig} engine - Probed engine.
 * @param {EngineCapabilities} capabilities - What the engine reported.
 * @returns {readonly ModelFeatureValue[]} Declared but unreported capabilities.
 */
const missingEngineFeatures = (
  config: PlatformConfig,
  engine: EngineConfig,
  capabilities: EngineCapabilities,
): readonly ModelFeatureValue[] => {
  const reported: ReadonlySet<EngineFeatureValue> = new Set(
    capabilities.features,
  );
  return [
    ...new Set<ModelFeatureValue>(
      engine.models.flatMap(
        (model: string): readonly ModelFeatureValue[] =>
          config.models[model]?.features ?? [],
      ),
    ),
  ].filter((feature: ModelFeatureValue): boolean => !reported.has(feature));
};

export type { CatalogState };
export {
  capabilitiesForModel,
  enginesForModel,
  missingEngineFeatures,
  toModelView,
  toModelViews,
};
