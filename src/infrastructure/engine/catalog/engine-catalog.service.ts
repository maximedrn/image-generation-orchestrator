import { ConfigService } from "@app/core/config/config.service";
import type {
  EngineConfig,
  PlatformConfig,
} from "@app/core/config/config.types";
import { EffectConcurrency } from "@app/core/runtime/runtime.constants";
import { ServiceTag } from "@app/core/runtime/service.constants";
import type { CatalogState } from "@app/infrastructure/engine/catalog/engine-catalog.helpers";
import { toModelViews } from "@app/infrastructure/engine/catalog/engine-catalog.helpers";
import type { EngineCatalogShape } from "@app/infrastructure/engine/catalog/engine-catalog.interface";
import type {
  EngineGatewayError,
  EngineGatewayShape,
} from "@app/infrastructure/engine/engine.interface";
import { EngineGateway } from "@app/infrastructure/engine/engine.service";
import type { EngineCapabilities } from "@app/infrastructure/engine/engine.types";
import type { ModelView } from "@app/modules/models/model.types";
import { Duration, Effect, Option, Ref, Schedule } from "effect";

/**
 * Probes one engine and caches what it reports.
 *
 * @param {EngineGatewayShape} gateway - Concrete inference transport adapter.
 * @param {Ref.Ref<CatalogState>} stateRef - Cached capabilities.
 * @param {EngineConfig} engine - Engine to probe.
 * @returns {Effect.Effect<EngineCapabilities, EngineGatewayError>} Capabilities.
 */
const refreshEngineCapabilities = (
  gateway: EngineGatewayShape,
  stateRef: Ref.Ref<CatalogState>,
  engine: EngineConfig,
): Effect.Effect<EngineCapabilities, EngineGatewayError> =>
  gateway.capabilities(engine).pipe(
    Effect.tap(
      (capabilities: EngineCapabilities): Effect.Effect<void> =>
        Ref.update(stateRef, (state: CatalogState): CatalogState => {
          const next: Map<string, EngineCapabilities> = new Map(state);
          next.set(engine.id, capabilities);
          return next;
        }),
    ),
  );

/**
 * Reads cached capabilities of one engine without contacting it.
 *
 * @param {Ref.Ref<CatalogState>} stateRef - Cached capabilities.
 * @param {string} engineId - Engine identifier.
 * @returns {Effect.Effect<Option.Option<EngineCapabilities>>} Cached entry.
 */
const getEngineCapabilities = (
  stateRef: Ref.Ref<CatalogState>,
  engineId: string,
): Effect.Effect<Option.Option<EngineCapabilities>> =>
  Ref.get(stateRef).pipe(
    Effect.map(
      (state: CatalogState): Option.Option<EngineCapabilities> =>
        Option.fromNullable(state.get(engineId)),
    ),
  );

/**
 * Reads cached capabilities, probing the engine when the cache has none.
 *
 * @param {EngineGatewayShape} gateway - Concrete inference transport adapter.
 * @param {Ref.Ref<CatalogState>} stateRef - Cached capabilities.
 * @param {EngineConfig} engine - Engine to read.
 * @returns {Effect.Effect<EngineCapabilities, EngineGatewayError>} Capabilities.
 */
const requireEngineCapabilities = (
  gateway: EngineGatewayShape,
  stateRef: Ref.Ref<CatalogState>,
  engine: EngineConfig,
): Effect.Effect<EngineCapabilities, EngineGatewayError> =>
  getEngineCapabilities(stateRef, engine.id).pipe(
    Effect.flatMap(
      (
        cached: Option.Option<EngineCapabilities>,
      ): Effect.Effect<EngineCapabilities, EngineGatewayError> =>
        Option.match(cached, {
          onNone: (): Effect.Effect<EngineCapabilities, EngineGatewayError> =>
            refreshEngineCapabilities(gateway, stateRef, engine),
          onSome: (
            capabilities: EngineCapabilities,
          ): Effect.Effect<EngineCapabilities, EngineGatewayError> =>
            Effect.succeed(capabilities),
        }),
    ),
  );

/**
 * Builds the public model catalog from configuration and cached capabilities.
 *
 * @param {PlatformConfig} config - Runtime limits and model registry.
 * @param {Ref.Ref<CatalogState>} stateRef - Cached capabilities.
 * @returns {Effect.Effect<readonly ModelView[]>} Public catalog.
 */
const listModelViews = (
  config: PlatformConfig,
  stateRef: Ref.Ref<CatalogState>,
): Effect.Effect<readonly ModelView[]> =>
  Ref.get(stateRef).pipe(
    Effect.map((state: CatalogState): readonly ModelView[] =>
      toModelViews(config, state),
    ),
  );

/**
 * Probes every configured engine once, ignoring the ones that do not answer.
 *
 * Engines are started after the platform reports healthy, so an unreachable
 * engine is the expected state for a while rather than a failure to report.
 *
 * @param {PlatformConfig} config - Runtime engine registry.
 * @param {EngineGatewayShape} gateway - Concrete inference transport adapter.
 * @param {Ref.Ref<CatalogState>} stateRef - Cached capabilities.
 * @returns {Effect.Effect<void>} One catalog refresh pass.
 */
const refreshAllEngines = (
  config: PlatformConfig,
  gateway: EngineGatewayShape,
  stateRef: Ref.Ref<CatalogState>,
): Effect.Effect<void> =>
  Effect.forEach(
    config.engines,
    (engine: EngineConfig): Effect.Effect<void> =>
      refreshEngineCapabilities(gateway, stateRef, engine).pipe(Effect.ignore),
    { concurrency: EffectConcurrency.unbounded, discard: true },
  );

/**
 * Builds the capability catalog over an atomic state reference.
 *
 * @param {PlatformConfig} config - Resolved platform configuration.
 * @param {EngineGatewayShape} gateway - Concrete inference transport adapter.
 * @param {Ref.Ref<CatalogState>} stateRef - Cached capabilities.
 * @returns {EngineCatalogShape} Catalog implementation.
 */
const createEngineCatalog = (
  config: PlatformConfig,
  gateway: EngineGatewayShape,
  stateRef: Ref.Ref<CatalogState>,
): EngineCatalogShape => ({
  get: (engineId: string): Effect.Effect<Option.Option<EngineCapabilities>> =>
    getEngineCapabilities(stateRef, engineId),
  models: (): Effect.Effect<readonly ModelView[]> =>
    listModelViews(config, stateRef),
  refresh: (
    engine: EngineConfig,
  ): Effect.Effect<EngineCapabilities, EngineGatewayError> =>
    refreshEngineCapabilities(gateway, stateRef, engine),
  require: (
    engine: EngineConfig,
  ): Effect.Effect<EngineCapabilities, EngineGatewayError> =>
    requireEngineCapabilities(gateway, stateRef, engine),
});

/** Cache of what every configured engine reports it can do. */
class EngineCatalog extends Effect.Service<EngineCatalog>()(
  ServiceTag.engineCatalog,
  {
    scoped: Effect.gen(function* engineCatalogService() {
      const config: PlatformConfig = yield* ConfigService;
      const gateway: EngineGatewayShape = yield* EngineGateway;
      const stateRef: Ref.Ref<CatalogState> = yield* Ref.make<CatalogState>(
        new Map<string, EngineCapabilities>(),
      );
      yield* Effect.forkScoped(
        Effect.forEach(
          config.engines,
          (engine: EngineConfig): Effect.Effect<void> =>
            refreshEngineCapabilities(gateway, stateRef, engine).pipe(
              Effect.retry(
                Schedule.spaced(
                  Duration.seconds(config.catalog.refreshSeconds),
                ),
              ),
              Effect.asVoid,
              Effect.orDie,
            ),
          { concurrency: EffectConcurrency.unbounded, discard: true },
        ),
      );
      return createEngineCatalog(config, gateway, stateRef);
    }),
  },
) {}

export {
  createEngineCatalog,
  EngineCatalog,
  getEngineCapabilities,
  listModelViews,
  refreshAllEngines,
  refreshEngineCapabilities,
  requireEngineCapabilities,
};
