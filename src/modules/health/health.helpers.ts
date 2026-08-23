import type {
  EngineConfig,
  ModelFeatureValue,
  PlatformConfig,
} from "@app/core/config/config.types";
import { EffectConcurrency } from "@app/core/runtime/runtime.constants";
import { missingEngineFeatures } from "@app/infrastructure/engine/catalog/engine-catalog.helpers";
import type { EngineCatalogShape } from "@app/infrastructure/engine/catalog/engine-catalog.interface";
import { EngineMessage } from "@app/infrastructure/engine/engine.constants";
import type {
  EngineGatewayError,
  EnginePoolShape,
} from "@app/infrastructure/engine/engine.interface";
import type { EngineCapabilities } from "@app/infrastructure/engine/engine.types";
import { Effect } from "effect";

/**
 * Warns when an engine cannot do everything its model aliases promise.
 *
 * @param {PlatformConfig} config - Runtime model registry.
 * @param {EngineConfig} engine - Probed engine.
 * @param {EngineCapabilities} capabilities - What the engine reported.
 * @returns {Effect.Effect<void>} Logging effect, silent when the two agree.
 */
const reportFeatureMismatch = (
  config: PlatformConfig,
  engine: EngineConfig,
  capabilities: EngineCapabilities,
): Effect.Effect<void> => {
  const missing: readonly ModelFeatureValue[] = missingEngineFeatures(
    config,
    engine,
    capabilities,
  );
  return missing.length === 0
    ? Effect.void
    : Effect.logWarning(EngineMessage.featureMismatch, {
        engineId: engine.id,
        missing,
      });
};

/**
 * Probes one configured engine and updates scheduler health atomically.
 *
 * The probe writes through the catalog, so the same exchange that decides
 * readiness is what keeps the published model capabilities current.
 *
 * @param {PlatformConfig} config - Runtime model registry.
 * @param {EngineConfig} engine - Engine instance to probe.
 * @param {EngineCatalogShape} catalog - Capability cache.
 * @param {EnginePoolShape} pool - Scheduler health/capacity port.
 * @returns {Effect.Effect<boolean>} `true` when image generation is supported.
 */
const probeEngine = (
  config: PlatformConfig,
  engine: EngineConfig,
  catalog: EngineCatalogShape,
  pool: EnginePoolShape,
): Effect.Effect<boolean> =>
  catalog.refresh(engine).pipe(
    Effect.flatMap(
      (capabilities: EngineCapabilities): Effect.Effect<boolean> =>
        capabilities.supportsImageGeneration
          ? reportFeatureMismatch(config, engine, capabilities).pipe(
              Effect.zipRight(pool.recordSuccess(engine.id)),
              Effect.as(true),
            )
          : pool.recordFailure(engine.id).pipe(Effect.as(false)),
    ),
    Effect.catchAll(
      (_error: EngineGatewayError): Effect.Effect<boolean> =>
        pool.recordFailure(engine.id).pipe(Effect.as(false)),
    ),
  );

/**
 * Probes all configured engines concurrently and counts usable instances.
 *
 * @param {PlatformConfig} config - Runtime engine and model registry.
 * @param {EngineCatalogShape} catalog - Capability cache.
 * @param {EnginePoolShape} pool - Scheduler health/capacity port.
 * @returns {Effect.Effect<number>} Number of engines ready for image generation.
 */
const countReadyEngines = (
  config: PlatformConfig,
  catalog: EngineCatalogShape,
  pool: EnginePoolShape,
): Effect.Effect<number> =>
  Effect.forEach(
    config.engines,
    (engine: EngineConfig): Effect.Effect<boolean> =>
      probeEngine(config, engine, catalog, pool),
    { concurrency: EffectConcurrency.unbounded },
  ).pipe(
    Effect.map(
      (results: readonly boolean[]): number =>
        results.filter((ready: boolean): boolean => ready).length,
    ),
  );

export { countReadyEngines, probeEngine, reportFeatureMismatch };
