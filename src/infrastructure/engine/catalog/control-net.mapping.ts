import { ModelAssetFile } from "@app/core/config/config.constants";
import type { ModelAsset } from "@app/core/config/schema/model-assets.schema";

/**
 * Selects the registered ControlNet set shared by discovery and submission.
 * @param {ModelAsset | undefined} checkpoint - Configured SDXL weights.
 * @return {string} Suffix used by the native ControlNet registry.
 */
const sdxlControlSuffix = (checkpoint: ModelAsset | undefined): string =>
  checkpoint?.file.endsWith(ModelAssetFile.ggufExtension)
    ? ModelAssetFile.sdxlMixedSuffix
    : ModelAssetFile.sdxlSuffix;

export { sdxlControlSuffix };
