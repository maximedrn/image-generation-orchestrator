import { ConfigService } from "@app/core/config/config.service";
import type { PlatformConfig } from "@app/core/config/config.types";
import type {
  AppContext,
  AppRuntime,
  RuntimeAdapterLayers,
} from "@app/core/runtime/runtime.types";
import { RateLimiter } from "@app/core/security/rate-limit.service";
import { SecurityService } from "@app/core/security/security.service";
import { DatabaseService } from "@app/infrastructure/database/database.service";
import { CallbackRepository } from "@app/infrastructure/database/repository/callbacks/callback-repository.service";
import { InputRepository } from "@app/infrastructure/database/repository/inputs/input-repository.service";
import { JobRepository } from "@app/infrastructure/database/repository/jobs/job-repository.service";
import { Dispatcher } from "@app/infrastructure/dispatcher/dispatcher.service";
import { EngineCatalog } from "@app/infrastructure/engine/catalog/engine-catalog.service";
import { EngineGateway } from "@app/infrastructure/engine/engine.service";
import { EnginePool } from "@app/infrastructure/engine/pool/engine-pool.service";
import { Notifier } from "@app/infrastructure/notifier/notifier.service";
import { InputStorage } from "@app/infrastructure/storage/input-storage.service";
import { ResultStorage } from "@app/infrastructure/storage/storage.service";
import { ImageService } from "@app/modules/images/image.service";
import { ImageGuideService } from "@app/modules/images/image-guide.service";
import { JobService } from "@app/modules/jobs/job.service";
import { ModelService } from "@app/modules/models/model.service";
import { FetchHttpClient, type HttpClient } from "@effect/platform";
import type { FileSystem } from "@effect/platform/FileSystem";
import { BunFileSystem } from "@effect/platform-bun";
import { Layer, ManagedRuntime } from "effect";

/** Every infrastructure port exposed to application services. */
type PortContext =
  | CallbackRepository
  | EngineCatalog
  | EngineGateway
  | EnginePool
  | InputRepository
  | InputStorage
  | JobRepository
  | RateLimiter
  | ResultStorage
  | SecurityService;

/**
 * Builds the platform layer holding configuration and the Bun/HTTP adapters.
 *
 * @param {PlatformConfig} config - Immutable startup configuration.
 * @returns {Layer.Layer<ConfigService | FileSystem | HttpClient.HttpClient>} Platform layer.
 */
const createPlatformLayer = (
  config: PlatformConfig,
): Layer.Layer<ConfigService | FileSystem | HttpClient.HttpClient> =>
  Layer.mergeAll(
    Layer.succeed(ConfigService, config),
    BunFileSystem.layer,
    FetchHttpClient.layer,
  );

/**
 * Builds the persistence ports, honouring the optional test adapters.
 *
 * All three repositories share one database connection, so the database layer
 * is provided once here rather than three times by the caller. It is also what
 * makes the callback a terminal transition owes writable in that transition's
 * own transaction.
 *
 * @param {RuntimeAdapterLayers} adapters - Optional replacement infrastructure.
 * @returns {Layer.Layer<CallbackRepository | InputRepository | JobRepository, never, ConfigService | FileSystem>} Repository layer.
 */
const createRepositoryLayer = (
  adapters: RuntimeAdapterLayers,
): Layer.Layer<
  CallbackRepository | InputRepository | JobRepository,
  never,
  ConfigService | FileSystem
> =>
  Layer.orDie(
    Layer.mergeAll(
      adapters.callbackRepository ?? CallbackRepository.Default,
      adapters.inputRepository ?? InputRepository.Default,
      adapters.jobRepository ?? JobRepository.Default,
    ).pipe(Layer.provide(DatabaseService.Default)),
  );

/**
 * Builds every infrastructure port, honouring the optional test adapters.
 *
 * Each service declares its own dependencies through `Effect.Service`, so this
 * only has to decide which implementation backs each port.
 *
 * @param {RuntimeAdapterLayers} adapters - Optional replacement infrastructure.
 * @returns {Layer.Layer<PortContext, never, ConfigService | FileSystem | HttpClient.HttpClient>} Port layer.
 */
const createPortLayer = (
  adapters: RuntimeAdapterLayers,
): Layer.Layer<
  PortContext,
  never,
  ConfigService | FileSystem | HttpClient.HttpClient
> => {
  const engineGateway: Layer.Layer<
    EngineGateway,
    never,
    HttpClient.HttpClient
  > = adapters.engineGateway ?? EngineGateway.Default;
  return Layer.mergeAll(
    engineGateway,
    EngineCatalog.Default.pipe(Layer.provide(engineGateway)),
    EnginePool.Default,
    createRepositoryLayer(adapters),
    Layer.orDie(adapters.inputStorage ?? InputStorage.Default),
    RateLimiter.Default,
    Layer.orDie(adapters.resultStorage ?? ResultStorage.Default),
    SecurityService.Default,
  );
};

/**
 * Creates the complete Effect layer graph from validated configuration.
 *
 * @param {PlatformConfig} config - Immutable startup configuration.
 * @param {RuntimeAdapterLayers} adapters - Optional replacement infrastructure.
 * @returns {Layer.Layer<AppContext>} Fully provided application layer.
 */
const createAppLayer = (
  config: PlatformConfig,
  adapters: RuntimeAdapterLayers = {},
): Layer.Layer<AppContext> => {
  const configLayer: Layer.Layer<ConfigService> = Layer.succeed(
    ConfigService,
    config,
  );
  const ports: Layer.Layer<PortContext> = createPortLayer(adapters).pipe(
    Layer.provide(createPlatformLayer(config)),
  );
  const foundation: Layer.Layer<ConfigService | PortContext> = Layer.merge(
    configLayer,
    ports,
  );
  // The job service validates a request against the published catalog, so the
  // model service is built first and handed to the layer that needs it.
  const models: Layer.Layer<ModelService> = ModelService.Default.pipe(
    Layer.provide(foundation),
  );
  const services: Layer.Layer<
    Dispatcher | ImageGuideService | ImageService | JobService | Notifier
  > = Layer.mergeAll(
    Dispatcher.Default,
    ImageGuideService.Default,
    ImageService.Default,
    JobService.Default,
    Notifier.Default,
  ).pipe(
    Layer.provide(Layer.merge(foundation, models)),
    // The sender is the second service that talks HTTP, after the engine
    // gateway, so the platform adapters have to reach this layer too.
    Layer.provide(createPlatformLayer(config)),
  );
  return Layer.mergeAll(configLayer, ports, models, services).pipe(Layer.orDie);
};

/**
 * Constructs the single ManagedRuntime used for the lifetime of the process.
 *
 * @param {PlatformConfig} config - Immutable startup configuration.
 * @param {RuntimeAdapterLayers} adapters - Optional replacement infrastructure.
 * @returns {AppRuntime} Managed application runtime.
 */
const createAppRuntime = (
  config: PlatformConfig,
  adapters: RuntimeAdapterLayers = {},
): AppRuntime => ManagedRuntime.make(createAppLayer(config, adapters));

export type { PortContext };
export {
  createAppLayer,
  createAppRuntime,
  createPlatformLayer,
  createPortLayer,
  createRepositoryLayer,
};
