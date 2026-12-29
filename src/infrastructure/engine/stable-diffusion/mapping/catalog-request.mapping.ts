import { ModelAssetFile, ModelFamily } from "@app/core/config/config.constants";
import type { EngineConfig } from "@app/core/config/config.types";
import type { ModelAsset } from "@app/core/config/schema/model-assets.schema";
import { sdxlControlSuffix } from "@app/infrastructure/engine/catalog/control-net.mapping";
import type { EngineGenerationRequest } from "@app/infrastructure/engine/engine.types";
import { toStableDiffusionImageGenerationRequest } from "@app/infrastructure/engine/stable-diffusion/mapping/request.mapping";
import { StableDiffusionCatalog } from "@app/infrastructure/engine/stable-diffusion/protocol/native.constants";
import type {
  StableDiffusionControlGuide,
  StableDiffusionImageGenerationRequest,
} from "@app/infrastructure/engine/stable-diffusion/protocol/native.types";

/**
 * Resolves a registered model in the native server catalog.
 * @param {string} category - Native catalog category.
 * @param {string} id - Registered asset identifier.
 * @param {ModelAsset | undefined} asset - Validated catalog file.
 * @return {string} Catalog-relative model path.
 */
const nativeModelPath = (
  category: string,
  id: string,
  asset: ModelAsset | undefined,
): string => {
  const filename: string =
    asset?.file.split(ModelAssetFile.pathSeparator).pop() ??
    id + ModelAssetFile.weightsExtension;
  return [category, filename].join(ModelAssetFile.pathSeparator);
};

/**
 * Resolves the checkpoint and each ordered guide against the engine catalog.
 * @param {EngineConfig} engine - Target engine and validated inventory.
 * @param {EngineGenerationRequest} generation - Request with resolved images.
 * @return {StableDiffusionImageGenerationRequest} Native model selection.
 */
const toCatalogRequest = (
  engine: EngineConfig,
  generation: EngineGenerationRequest,
): StableDiffusionImageGenerationRequest => {
  const xl: boolean =
    engine.sdxlModels?.includes(generation.job.model) ?? false;
  const family: (typeof ModelFamily)[keyof typeof ModelFamily] = xl
    ? ModelFamily.sdxl
    : ModelFamily.sd1;
  const payload: StableDiffusionImageGenerationRequest =
    toStableDiffusionImageGenerationRequest(generation);
  const checkpoint: ModelAsset | undefined =
    engine.modelAssets?.checkpoints[generation.job.model];
  const suffix: string = sdxlControlSuffix(checkpoint);
  const controls: readonly StableDiffusionControlGuide[] | undefined = xl
    ? payload.controls?.map(
        (guide: StableDiffusionControlGuide): StableDiffusionControlGuide => ({
          ...guide,
          model: guide.model + suffix,
        }),
      )
    : payload.controls;
  const firstControl: StableDiffusionControlGuide | undefined =
    controls?.[StableDiffusionCatalog.firstGuide];
  return {
    ...payload,
    ...(controls && { controls }),
    model: {
      models: {
        model: nativeModelPath(
          ModelAssetFile.checkpoints,
          generation.job.model,
          checkpoint,
        ),
        ...(firstControl
          ? {
              control_net: nativeModelPath(
                StableDiffusionCatalog.controlNet,
                firstControl.model,
                engine.modelAssets?.controlnets[firstControl.model],
              ),
            }
          : {}),
      },
      recipe: firstControl
        ? StableDiffusionCatalog[family].controlled
        : StableDiffusionCatalog[family].plain,
    },
  };
};

export { toCatalogRequest };
