import {
  ConfigMessage,
  ModelAssetFile,
  ModelAssetPattern,
} from "@app/core/config/config.constants";
import { Array as EffectArray, Schema } from "effect";

/** An integrity-checked file from the engine's model directories. */
const ModelAssetSchema = Schema.Struct({
  file: Schema.NonEmptyString,
  sha256: Schema.String.pipe(Schema.pattern(ModelAssetPattern.sha256)),
  url: Schema.optional(
    Schema.String.pipe(Schema.pattern(ModelAssetPattern.url)),
  ),
});

/** An asset decoded from its catalog entry. */
type ModelAsset = Schema.Schema.Type<typeof ModelAssetSchema>;

/** Model files indexed by their stable catalog IDs. */
const NamedAssetsSchema = Schema.Record({
  key: Schema.String.pipe(Schema.pattern(ModelAssetPattern.id)),
  value: ModelAssetSchema,
});

/** Unrefined catalog sections keyed by stable asset identifiers. */
const AssetCatalogSchema = Schema.Struct({
  checkpoints: NamedAssetsSchema,
  controlnets: NamedAssetsSchema,
  guides: NamedAssetsSchema,
});

/** The decoded inventory of checkpoints, ControlNets and guide models. */
type ModelAssets = Schema.Schema.Type<typeof AssetCatalogSchema>;

/** Native checkpoint and ControlNet containers supported by the engine. */
const weightExtensions: readonly string[] = [
  ModelAssetFile.weightsExtension,
  ModelAssetFile.ggufExtension,
];

/**
 * Validates that every model file follows the engine's directory layout.
 * @param {Readonly<Record<string, ModelAsset>>} assets - Files indexed by ID.
 * @param {string} directory - Directory relative to the model root.
 * @param {readonly string[]} extensions - Allowed extensions with leading dots.
 * @return {boolean} Whether the paths agree with their asset IDs.
 */
const pathsMatchIds = (
  assets: Readonly<Record<string, ModelAsset>>,
  directory: string,
  extensions: readonly string[],
): boolean =>
  Object.keys(assets).every((id: string): boolean =>
    extensions.some(
      (extension: string): boolean =>
        assets[id]?.file ===
        `${directory}${ModelAssetFile.pathSeparator}${id}${extension}`,
    ),
  );

/**
 * Checks the catalog against the runtime model layout.
 * @param {ModelAssets} assets - Configured model files.
 * @return {boolean | string} Validation result or a message for the operator.
 */
const validateAssetPaths = (assets: ModelAssets): boolean | string => {
  const checkpoints: readonly string[] = Object.keys(assets.checkpoints);
  return (
    (EffectArray.isNonEmptyReadonlyArray(checkpoints) &&
      pathsMatchIds(
        assets.checkpoints,
        ModelAssetFile.checkpoints,
        weightExtensions,
      ) &&
      pathsMatchIds(
        assets.controlnets,
        ModelAssetFile.controlnets,
        weightExtensions,
      ) &&
      pathsMatchIds(assets.guides, ModelAssetFile.guides, [
        ModelAssetFile.guideExtension,
      ]) &&
      Object.keys(assets.guides).every((id: string): boolean =>
        ModelAssetPattern.guideId.test(id),
      )) ||
    ConfigMessage.invalidModelFilename
  );
};

/** Physical assets available for selection by generation requests. */
const ModelAssetsSchema = AssetCatalogSchema.pipe(
  Schema.filter(validateAssetPaths),
);

/**
 * Lists all declared asset files in catalog order.
 *
 * @param {ModelAssets} assets - Validated checkpoint, control and guide files.
 * @return {readonly ModelAsset[]} Files in catalog order.
 */
const listModelAssets = (assets: ModelAssets): readonly ModelAsset[] => [
  ...Object.values(assets.checkpoints),
  ...Object.values(assets.controlnets),
  ...Object.values(assets.guides),
];

export type { ModelAsset, ModelAssets };
export { listModelAssets, ModelAssetsSchema };
