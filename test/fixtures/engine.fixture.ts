import type { EngineConfig } from "@app/core/config/config.types";
import type { EngineCatalogShape } from "@app/infrastructure/engine/catalog/engine-catalog.interface";
import { EngineFeature } from "@app/infrastructure/engine/engine.constants";
import type { EngineGatewayError } from "@app/infrastructure/engine/engine.interface";
import type {
  EngineCapabilities,
  EngineFeatureValue,
  EngineGenerationRequest,
} from "@app/infrastructure/engine/engine.types";
import { OutputFormat } from "@app/modules/jobs/job.constants";
import type { JobCreateRequest } from "@app/modules/jobs/job.types";
import type { ModelServiceShape } from "@app/modules/models/model.interface";
import type { ModelView } from "@app/modules/models/model.types";
import {
  JobRequestFixture,
  TestIdentifier,
} from "@test/fixtures/platform.fixture";
import { Effect, Option } from "effect";

/** Every capability a fake engine reports unless a scenario narrows them. */
const FullEngineFeatures: readonly EngineFeatureValue[] = [
  EngineFeature.multiControlNet,
  EngineFeature.hires,
  EngineFeature.imageToImage,
  EngineFeature.inpaint,
  EngineFeature.ipAdapter,
  EngineFeature.lora,
  EngineFeature.referenceImages,
];

/**
 * Builds one capability payload, overriding only what a scenario cares about.
 *
 * @param {Partial<EngineCapabilities>} overrides - Fields the scenario pins.
 * @returns {EngineCapabilities} Complete provider-neutral capabilities.
 */
const createCapabilitiesFixture = (
  overrides: Partial<EngineCapabilities> = {},
): EngineCapabilities => ({
  controlNetModels: [],
  features: FullEngineFeatures,
  loras: [],
  outputFormats: [],
  samplers: [],
  schedulers: [],
  supportsImageGeneration: true,
  upscalers: [],
  ...overrides,
});

/**
 * Builds a catalog that always answers with one fixed capability payload.
 *
 * @param {EngineCapabilities} capabilities - Payload every engine reports.
 * @returns {EngineCatalogShape} Stub catalog with no background refresh.
 */
const createStubCatalog = (
  capabilities: EngineCapabilities = createCapabilitiesFixture(),
): EngineCatalogShape => ({
  get: (): Effect.Effect<Option.Option<EngineCapabilities>> =>
    Effect.succeed(Option.some(capabilities)),
  models: (): Effect.Effect<readonly ModelView[]> => Effect.succeed([]),
  refresh: (
    _engine: EngineConfig,
  ): Effect.Effect<EngineCapabilities, EngineGatewayError> =>
    Effect.succeed(capabilities),
  require: (
    _engine: EngineConfig,
  ): Effect.Effect<EngineCapabilities, EngineGatewayError> =>
    Effect.succeed(capabilities),
});

/**
 * Wraps one durable request as a generation with nothing left to resolve.
 *
 * @param {JobCreateRequest} job - Durable request being submitted.
 * @param {Partial<EngineGenerationRequest>} overrides - Resolved references.
 * @returns {EngineGenerationRequest} Generation an adapter can translate.
 */
const createGenerationFixture = (
  job: JobCreateRequest = JobRequestFixture,
  overrides: Partial<EngineGenerationRequest> = {},
): EngineGenerationRequest => ({ images: {}, job, loras: [], ...overrides });

/**
 * Builds one catalog entry, overriding only what a scenario cares about.
 *
 * @param {Partial<ModelView>} overrides - Fields the scenario pins.
 * @returns {ModelView} Complete public catalog entry.
 */
const createModelViewFixture = (
  overrides: Partial<ModelView> = {},
): ModelView => ({
  available: true,
  controlNetModels: [],
  features: [],
  id: TestIdentifier.model,
  loras: [],
  maxHeight: 2048,
  maxWidth: 2048,
  outputFormats: [OutputFormat.png],
  samplers: [],
  schedulers: [],
  upscalers: [],
  ...overrides,
});

/**
 * Builds a model service answering with one fixed catalog.
 *
 * @param {readonly ModelView[]} models - Catalog every caller receives.
 * @returns {ModelServiceShape} Stub catalog service.
 */
const createStubModelService = (
  models: readonly ModelView[] = [createModelViewFixture()],
): ModelServiceShape => ({
  list: (): Effect.Effect<readonly ModelView[]> => Effect.succeed(models),
});

export {
  createCapabilitiesFixture,
  createGenerationFixture,
  createModelViewFixture,
  createStubCatalog,
  createStubModelService,
  FullEngineFeatures,
};
