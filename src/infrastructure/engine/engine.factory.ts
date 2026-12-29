import type {
  EngineConfig,
  EngineProviderValue,
} from "@app/core/config/config.types";
import { EngineProtocolError } from "@app/core/errors/error.types";
import { EngineMessage } from "@app/infrastructure/engine/engine.constants";
import type {
  EngineGatewayError,
  EngineGatewayShape,
} from "@app/infrastructure/engine/engine.interface";
import type {
  EngineCapabilities,
  EngineGenerationRequest,
  EngineJob,
  EngineSubmission,
} from "@app/infrastructure/engine/engine.types";
import type { JobCreateRequest } from "@app/modules/jobs/job.types";
import { Effect, Option, Stream } from "effect";

/** Registry of concrete inference adapters keyed by provider identifier. */
type EngineAdapterRegistry = Readonly<
  Partial<Record<EngineProviderValue, EngineGatewayShape>>
>;

/**
 * Resolves the concrete transport adapter registered for one engine instance.
 *
 * @param {EngineAdapterRegistry} registry - Provider-to-adapter registry.
 * @param {EngineConfig} engine - Target configured engine.
 * @returns {Effect.Effect<EngineGatewayShape, EngineProtocolError>} Concrete adapter.
 */
const resolveEngineAdapter = (
  registry: EngineAdapterRegistry,
  engine: EngineConfig,
): Effect.Effect<EngineGatewayShape, EngineProtocolError> =>
  Option.match(Option.fromNullable(registry[engine.provider]), {
    onNone: (): Effect.Effect<EngineGatewayShape, EngineProtocolError> =>
      Effect.fail(
        new EngineProtocolError({
          engineId: engine.id,
          message: `${EngineMessage.noAdapter}: ${engine.provider}`,
        }),
      ),
    onSome: (
      adapter: EngineGatewayShape,
    ): Effect.Effect<EngineGatewayShape, EngineProtocolError> =>
      Effect.succeed(adapter),
  });

/**
 * Resolves the selected engine before opening its native stream.
 * @param {EngineAdapterRegistry} registry - Available engine adapters.
 * @param {EngineConfig} engine - Target inference engine.
 * @param {string} remoteJobId - Native job identifier.
 * @param {JobCreateRequest} request - Admitted generation parameters.
 * @return {Stream.Stream<EngineJob, EngineGatewayError>} Native job updates.
 */
const observeOnEngine = (
  registry: EngineAdapterRegistry,
  engine: EngineConfig,
  remoteJobId: string,
  request: JobCreateRequest,
): Stream.Stream<EngineJob, EngineGatewayError> =>
  Stream.unwrap(
    resolveEngineAdapter(registry, engine).pipe(
      Effect.map(
        (
          adapter: EngineGatewayShape,
        ): Stream.Stream<EngineJob, EngineGatewayError> =>
          adapter.observe(engine, remoteJobId, request),
      ),
    ),
  );

/**
 * Builds a provider router implementing the provider-neutral engine gateway port.
 *
 * @param {EngineAdapterRegistry} registry - Concrete provider adapters.
 * @returns {EngineGatewayShape} Provider-agnostic engine gateway.
 */
const createEngineGatewayRouter = (
  registry: EngineAdapterRegistry,
): EngineGatewayShape => ({
  cancel: (
    engine: EngineConfig,
    remoteJobId: string,
  ): Effect.Effect<EngineJob, EngineGatewayError> =>
    resolveEngineAdapter(registry, engine).pipe(
      Effect.flatMap(
        (
          adapter: EngineGatewayShape,
        ): Effect.Effect<EngineJob, EngineGatewayError> =>
          adapter.cancel(engine, remoteJobId),
      ),
    ),
  capabilities: (
    engine: EngineConfig,
  ): Effect.Effect<EngineCapabilities, EngineGatewayError> =>
    resolveEngineAdapter(registry, engine).pipe(
      Effect.flatMap(
        (
          adapter: EngineGatewayShape,
        ): Effect.Effect<EngineCapabilities, EngineGatewayError> =>
          adapter.capabilities(engine),
      ),
    ),
  /**
   * Opens the job events supplied by the registered engine.
   * @param {EngineConfig} engine - Target inference engine.
   * @param {string} remoteJobId - Native job identifier.
   * @param {JobCreateRequest} request - Admitted generation parameters.
   * @return {Stream.Stream<EngineJob, EngineGatewayError>} Native job updates.
   */
  observe: (
    engine: EngineConfig,
    remoteJobId: string,
    request: JobCreateRequest,
  ): Stream.Stream<EngineJob, EngineGatewayError> =>
    observeOnEngine(registry, engine, remoteJobId, request),
  poll: (
    engine: EngineConfig,
    remoteJobId: string,
    request?: JobCreateRequest,
  ): Effect.Effect<EngineJob, EngineGatewayError> =>
    resolveEngineAdapter(registry, engine).pipe(
      Effect.flatMap(
        (
          adapter: EngineGatewayShape,
        ): Effect.Effect<EngineJob, EngineGatewayError> =>
          adapter.poll(engine, remoteJobId, request),
      ),
    ),
  submit: (
    engine: EngineConfig,
    generation: EngineGenerationRequest,
  ): Effect.Effect<EngineSubmission, EngineGatewayError> =>
    resolveEngineAdapter(registry, engine).pipe(
      Effect.flatMap(
        (
          adapter: EngineGatewayShape,
        ): Effect.Effect<EngineSubmission, EngineGatewayError> =>
          adapter.submit(engine, generation),
      ),
    ),
});

export type { EngineAdapterRegistry };
export { createEngineGatewayRouter, resolveEngineAdapter };
