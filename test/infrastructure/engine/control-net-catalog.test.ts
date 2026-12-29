import { expect, test } from "bun:test";
import { ModelFamily, ModelFeature } from "@app/core/config/config.constants";
import type {
  EngineConfig,
  ModelConfig,
  PlatformConfig,
} from "@app/core/config/config.types";
import {
  type CatalogState,
  toModelView,
} from "@app/infrastructure/engine/catalog/engine-catalog.helpers";
import {
  BaseRequest,
  MixedAssets,
  MixedCatalog,
} from "@test/fixtures/control-net.fixture";
import { createCapabilitiesFixture } from "@test/fixtures/engine.fixture";
import {
  createPlatformConfigFixture,
  getFirstEngineFixture,
} from "@test/fixtures/platform.fixture";
import { TestTempRoot } from "@test/fixtures/test.constants";

test("exposes only the guides available for the selected checkpoint family", (): void => {
  const config: PlatformConfig = createPlatformConfigFixture(TestTempRoot);
  const engine: EngineConfig = getFirstEngineFixture(config);
  const catalog: CatalogState = new Map([
    [
      engine.id,
      createCapabilitiesFixture({
        controlNetModels: MixedCatalog.assets,
      }),
    ],
  ]);
  const model: ModelConfig = {
    features: [ModelFeature.multiControlNet],
    maxHeight: config.limits.maxHeight,
    maxWidth: config.limits.maxWidth,
  };
  expect(
    toModelView(config, catalog, BaseRequest.model, model).controlNetModels,
  ).toEqual(MixedCatalog.sd1);
  expect(
    toModelView(config, catalog, BaseRequest.model, {
      ...model,
      family: ModelFamily.sdxl,
    }).controlNetModels,
  ).toEqual(MixedCatalog.sdxl);
  const mixed: PlatformConfig = {
    ...config,
    modelSource: { ...config.modelSource, assets: MixedAssets },
  };
  expect(
    toModelView(mixed, catalog, BaseRequest.model, {
      ...model,
      family: ModelFamily.sdxl,
    }).controlNetModels,
  ).toEqual(MixedCatalog.mixed);
});
