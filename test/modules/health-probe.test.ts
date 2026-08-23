import { afterEach, describe, expect, test } from "bun:test";
import { EngineUnavailableError } from "@app/core/errors/error.types";
import type { EngineCatalogShape } from "@app/infrastructure/engine/catalog/engine-catalog.interface";
import { EngineFeature } from "@app/infrastructure/engine/engine.constants";
import type { EngineGatewayError } from "@app/infrastructure/engine/engine.interface";
import type { EngineCapabilities } from "@app/infrastructure/engine/engine.types";
import {
  countReadyEngines,
  reportFeatureMismatch,
} from "@app/modules/health/health.helpers";
import {
  completedRemoteJob,
  createWorkerHarness,
  type WorkerHarness,
} from "@test/fixtures/dispatcher-worker.fixture";
import {
  createCapabilitiesFixture,
  createStubCatalog,
} from "@test/fixtures/engine.fixture";
import { Effect, Exit } from "effect";

/** Harnesses opened by the running test. */
const OpenHarnesses: WorkerHarness[] = [];

/**
 * Opens one tracked harness so the database is always closed afterwards.
 *
 * @param {Parameters<typeof createWorkerHarness>[0]} options - Scenario options.
 * @returns {WorkerHarness} Tracked worker harness.
 */
const openHarness = (
  options: Parameters<typeof createWorkerHarness>[0],
): WorkerHarness => {
  const harness: WorkerHarness = createWorkerHarness(options);
  OpenHarnesses.push(harness);
  return harness;
};

afterEach((): void => {
  for (const harness of OpenHarnesses.splice(0)) {
    harness.database.client.close();
  }
});

describe("engine readiness probing", (): void => {
  test("counts an engine that fails its capability probe as unusable", async (): Promise<void> => {
    const harness: WorkerHarness = openHarness({
      script: { responses: [completedRemoteJob()] },
    });
    const failingCatalog: EngineCatalogShape = {
      ...createStubCatalog(),
      refresh: (): Effect.Effect<EngineCapabilities, EngineGatewayError> =>
        Effect.fail(new EngineUnavailableError({ message: "probe refused" })),
    };
    const ready: number = await Effect.runPromise(
      countReadyEngines(
        harness.config,
        failingCatalog,
        harness.dependencies.pool,
      ),
    );
    expect(ready).toBe(0);
    expect(harness.poolCalls.failure).toBe(1);
  });

  test("counts an engine reporting every declared capability as usable", async (): Promise<void> => {
    const harness: WorkerHarness = openHarness({
      script: { responses: [completedRemoteJob()] },
    });
    const ready: number = await Effect.runPromise(
      countReadyEngines(
        harness.config,
        createStubCatalog(),
        harness.dependencies.pool,
      ),
    );
    expect(ready).toBe(1);
    expect(harness.poolCalls.success).toBe(1);
  });

  test("reports the declared capabilities an engine does not offer", async (): Promise<void> => {
    const harness: WorkerHarness = openHarness({
      script: { responses: [completedRemoteJob()] },
    });
    const narrowed: EngineCapabilities = createCapabilitiesFixture({
      features: [EngineFeature.imageToImage],
    });
    const mismatch: Exit.Exit<void> = await Effect.runPromise(
      Effect.exit(
        reportFeatureMismatch(harness.config, harness.engine, narrowed),
      ),
    );
    // The probe stays a warning: an engine short of a declared capability is a
    // deployment mistake, not a reason to take a working engine out of rotation.
    expect(Exit.isSuccess(mismatch)).toBe(true);
  });
});
