import type { EngineConfig } from "@app/core/config/config.types";
import type { EngineGatewayError } from "@app/infrastructure/engine/engine.interface";
import type { EngineCapabilities } from "@app/infrastructure/engine/engine.types";
import type { ModelView } from "@app/modules/models/model.types";
import type { Effect, Option } from "effect";

/**
 * Cache of what every configured engine reports it can do.
 *
 * Engines are started after the platform reports healthy, so this is empty for
 * a while after boot. Every reader therefore has to handle an absent entry
 * rather than assume the catalog is populated.
 */
interface EngineCatalogShape {
  /** Reads the cached capabilities of one engine without contacting it. */
  readonly get: (
    engineId: string,
  ) => Effect.Effect<Option.Option<EngineCapabilities>>;
  /** Lists what every configured model alias currently offers. */
  readonly models: () => Effect.Effect<readonly ModelView[]>;
  /** Probes one engine and stores what it reports. */
  readonly refresh: (
    engine: EngineConfig,
  ) => Effect.Effect<EngineCapabilities, EngineGatewayError>;
  /** Reads cached capabilities, probing the engine when there are none. */
  readonly require: (
    engine: EngineConfig,
  ) => Effect.Effect<EngineCapabilities, EngineGatewayError>;
}

export type { EngineCatalogShape };
