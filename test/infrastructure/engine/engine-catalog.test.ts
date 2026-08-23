import { describe, expect, test } from "bun:test";
import { ModelFeature } from "@app/core/config/config.constants";
import type {
  EngineConfig,
  PlatformConfig,
} from "@app/core/config/config.types";
import { EngineUnavailableError } from "@app/core/errors/error.types";
import {
  missingEngineFeatures,
  toModelViews,
} from "@app/infrastructure/engine/catalog/engine-catalog.helpers";
import type { EngineCatalogShape } from "@app/infrastructure/engine/catalog/engine-catalog.interface";
import { createEngineCatalog } from "@app/infrastructure/engine/catalog/engine-catalog.service";
import { EngineFeature } from "@app/infrastructure/engine/engine.constants";
import type {
  EngineGatewayError,
  EngineGatewayShape,
} from "@app/infrastructure/engine/engine.interface";
import type {
  EngineCapabilities,
  EngineJob,
  EngineSubmission,
} from "@app/infrastructure/engine/engine.types";
import type { ModelView } from "@app/modules/models/model.types";
import { createCapabilitiesFixture } from "@test/fixtures/engine.fixture";
import {
  createPlatformConfigFixture,
  getFirstEngineFixture,
  TestIdentifier,
} from "@test/fixtures/platform.fixture";
import { TestTempRoot } from "@test/fixtures/test.constants";
import { Effect, Option, Ref } from "effect";

/** Configuration every scenario in this suite starts from. */
const CatalogConfig: PlatformConfig = createPlatformConfigFixture(
  `${TestTempRoot}/engine-catalog`,
);

/** Capabilities the reachable engine reports. */
const ReportedCapabilities: EngineCapabilities = createCapabilitiesFixture({
  loras: [{ name: TestIdentifier.lora, path: "loras/detail.safetensors" }],
  samplers: ["euler_a"],
});

/**
 * Builds a gateway whose capability probe either answers or refuses.
 *
 * @param {boolean} reachable - Whether the probe answers.
 * @returns {EngineGatewayShape} Gateway exercising only its probe.
 */
const createProbeGateway = (reachable: boolean): EngineGatewayShape => ({
  cancel: (): Effect.Effect<EngineJob, EngineGatewayError> =>
    Effect.die("unused"),
  capabilities: (): Effect.Effect<EngineCapabilities, EngineGatewayError> =>
    reachable
      ? Effect.succeed(ReportedCapabilities)
      : Effect.fail(new EngineUnavailableError({ message: "engine is down" })),
  poll: (): Effect.Effect<EngineJob, EngineGatewayError> =>
    Effect.die("unused"),
  submit: (): Effect.Effect<EngineSubmission, EngineGatewayError> =>
    Effect.die("unused"),
});

/**
 * Builds one catalog over an empty cache and a scripted gateway.
 *
 * @param {boolean} reachable - Whether the engine answers its probe.
 * @returns {Effect.Effect<EngineCatalogShape>} Catalog with no background loop.
 */
const openCatalog = (reachable: boolean): Effect.Effect<EngineCatalogShape> =>
  Ref.make<ReadonlyMap<string, EngineCapabilities>>(new Map()).pipe(
    Effect.map(
      (
        stateRef: Ref.Ref<ReadonlyMap<string, EngineCapabilities>>,
      ): EngineCatalogShape =>
        createEngineCatalog(
          CatalogConfig,
          createProbeGateway(reachable),
          stateRef,
        ),
    ),
  );

describe("engine capability catalog", (): void => {
  test("publishes an alias as unavailable until an engine answers", async (): Promise<void> => {
    const models: readonly ModelView[] = await Effect.runPromise(
      openCatalog(true).pipe(
        Effect.flatMap(
          (catalog: EngineCatalogShape): Effect.Effect<readonly ModelView[]> =>
            catalog.models(),
        ),
      ),
    );
    expect(models).toHaveLength(1);
    expect(models[0]?.available).toBe(false);
    expect(models[0]?.loras).toEqual([]);
    // The declared capabilities are answered whether or not an engine replied.
    expect(models[0]?.features).toContain(ModelFeature.lora);
  });

  test("publishes what the engine reports once it has been probed", async (): Promise<void> => {
    const models: readonly ModelView[] = await Effect.runPromise(
      Effect.gen(function* refreshedEffect() {
        const catalog: EngineCatalogShape = yield* openCatalog(true);
        yield* catalog.refresh(getFirstEngineFixture(CatalogConfig));
        return yield* catalog.models();
      }),
    );
    expect(models[0]?.available).toBe(true);
    expect(models[0]?.loras).toEqual([{ name: TestIdentifier.lora }]);
    expect(models[0]?.samplers).toEqual(["euler_a"]);
  });

  test("probes on demand when the cache has no entry", async (): Promise<void> => {
    const capabilities: EngineCapabilities = await Effect.runPromise(
      openCatalog(true).pipe(
        Effect.flatMap(
          (
            catalog: EngineCatalogShape,
          ): Effect.Effect<EngineCapabilities, EngineGatewayError> =>
            catalog.require(getFirstEngineFixture(CatalogConfig)),
        ),
      ),
    );
    expect(capabilities.samplers).toEqual(["euler_a"]);
  });

  // Submission calls this on every job, so a second one must not re-probe: the
  // cache exists precisely to keep the engine out of the hot path.
  test("serves a second requirement from the cache", async (): Promise<void> => {
    const capabilities: EngineCapabilities = await Effect.runPromise(
      Effect.gen(function* cachedEffect() {
        const catalog: EngineCatalogShape = yield* openCatalog(true);
        const engine: EngineConfig = getFirstEngineFixture(CatalogConfig);
        yield* catalog.require(engine);
        return yield* catalog.require(engine);
      }),
    );
    expect(capabilities.samplers).toEqual(["euler_a"]);
  });

  test("publishes every alias in a stable order", (): void => {
    const paired: PlatformConfig = {
      ...CatalogConfig,
      models: {
        "zzz-last": { features: [], maxHeight: 512, maxWidth: 512 },
        ...CatalogConfig.models,
        "aaa-first": { features: [], maxHeight: 512, maxWidth: 512 },
      },
    };
    const models: readonly ModelView[] = toModelViews(paired, new Map());
    expect(models.map((model: ModelView): string => model.id)).toEqual([
      "aaa-first",
      TestIdentifier.model,
      "zzz-last",
    ]);
  });

  test("names nothing missing for an engine serving an unknown alias", (): void => {
    const engine: EngineConfig = {
      ...getFirstEngineFixture(CatalogConfig),
      models: ["never-configured"],
    };
    expect(
      missingEngineFeatures(CatalogConfig, engine, createCapabilitiesFixture()),
    ).toEqual([]);
  });

  test("leaves the cache empty when the engine cannot be reached", async (): Promise<void> => {
    const cached: Option.Option<EngineCapabilities> = await Effect.runPromise(
      Effect.gen(function* unreachableEffect() {
        const catalog: EngineCatalogShape = yield* openCatalog(false);
        const engine: EngineConfig = getFirstEngineFixture(CatalogConfig);
        yield* Effect.ignore(catalog.refresh(engine));
        return yield* catalog.get(engine.id);
      }),
    );
    expect(Option.isNone(cached)).toBe(true);
  });

  test("bounds the published dimensions by the stricter of the two limits", (): void => {
    const bounded: PlatformConfig = {
      ...CatalogConfig,
      limits: { ...CatalogConfig.limits, maxWidth: 1024 },
    };
    const models: readonly ModelView[] = toModelViews(bounded, new Map());
    expect(models[0]?.maxWidth).toBe(1024);
    expect(models[0]?.maxHeight).toBe(2048);
  });

  test("names the declared capabilities an engine does not report", (): void => {
    const missing: readonly string[] = missingEngineFeatures(
      CatalogConfig,
      getFirstEngineFixture(CatalogConfig),
      createCapabilitiesFixture({ features: [EngineFeature.imageToImage] }),
    );
    expect(missing).toContain(ModelFeature.controlNet);
    expect(missing).not.toContain(ModelFeature.imageToImage);
  });
});
