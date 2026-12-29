import { describe, expect, test } from "bun:test";
import {
  ConfigEnvironment,
  EngineBackend,
  EngineProvider,
} from "@app/core/config/config.constants";
import { loadConfig } from "@app/core/config/config.service";
import type {
  EngineConfig,
  PlatformConfig,
} from "@app/core/config/config.types";
import {
  validateEngineUrl,
  validateModelAssignments,
  validateUniqueEngineIds,
} from "@app/core/config/config.validation";
import type { ConfigError } from "@app/core/errors/error.types";
import { BunFileSystem } from "@effect/platform-bun";
import {
  createPlatformConfigFixture,
  getFirstEngineFixture,
} from "@test/fixtures/platform.fixture";
import {
  TestCaller,
  TestConfigExample,
  TestTempRoot,
} from "@test/fixtures/test.constants";
import { Effect, Exit } from "effect";

/** Checkpoint included in the repository's example configuration. */
const ExampleCheckpoint = {
  file: "checkpoints/example-inpaint.safetensors",
  id: "example-inpaint",
} as const;

/** Environment values exercised by the overlay tests. */
const TestEnvironment = {
  apiKey: TestCaller.apiKeyVariable,
  backend: ConfigEnvironment.engineBackend,
  engineUrl: ConfigEnvironment.engineUrl,
  port: ConfigEnvironment.port,
} as const;

/** Value reused across this suite. */
const TestStorageRoot: string = `${TestTempRoot}/config-test`;

/** Test-only configuration secret that must never be logged. */
const TestApiKey: string = "resolved-secret";

/** Unsupported URL used to prove protocol validation is explicit. */
const UnsupportedEngineUrl: string = "ftp://127.0.0.1:8080";

/** Additional model name deliberately left unassigned to every engine. */
const UnassignedModel: string = "unassigned-model";

/**
 * Executes a validation effect and reports whether it failed as expected.
 *
 * @param {Effect.Effect<void, ConfigError>} effect - Validation effect.
 * @returns {Promise<boolean>} Whether the effect failed.
 */
const validationFails = async (
  effect: Effect.Effect<void, ConfigError>,
): Promise<boolean> => {
  const exit: Exit.Exit<void, ConfigError> =
    await Effect.runPromiseExit(effect);
  return Exit.isFailure(exit);
};

/**
 * Copies the shipped platform document to a disposable path.
 *
 * @returns {Promise<string>} Temporary configuration file path.
 */
const writeTemporaryConfig = async (): Promise<string> => {
  const path: string = `${TestTempRoot}/platform-config-${crypto.randomUUID()}.yaml`;
  await Bun.write(path, await Bun.file(TestConfigExample).text());
  return path;
};

describe("configuration loading", (): void => {
  test("decodes YAML and resolves the bearer secret from the environment", async (): Promise<void> => {
    const config: PlatformConfig = await Effect.runPromise(
      loadConfig(await writeTemporaryConfig(), {
        [TestEnvironment.apiKey]: TestApiKey,
      }).pipe(Effect.provide(BunFileSystem.layer)),
    );
    expect(config.security.apiKey).toBe(TestApiKey);
    expect(config.engines[0]?.provider).toBe(EngineProvider.stableDiffusionCpp);
  });

  test("fails when bearer authentication references a missing secret", async (): Promise<void> => {
    const exit: Exit.Exit<PlatformConfig, ConfigError> =
      await Effect.runPromiseExit(
        loadConfig(await writeTemporaryConfig(), {}).pipe(
          Effect.provide(BunFileSystem.layer),
        ),
      );
    expect(Exit.isFailure(exit)).toBe(true);
  });

  test("applies the environment overlay on top of the YAML document", async (): Promise<void> => {
    const config: PlatformConfig = await Effect.runPromise(
      loadConfig(await writeTemporaryConfig(), {
        [TestEnvironment.apiKey]: TestApiKey,
        [TestEnvironment.backend]: EngineBackend.cuda,
        [TestEnvironment.engineUrl]: "http://127.0.0.1:9000",
        [TestEnvironment.port]: "8123",
      }).pipe(Effect.provide(BunFileSystem.layer)),
    );
    expect(config.server.port).toBe(8123);
    expect(config.engines[0]?.backend).toBe(EngineBackend.cuda);
    expect(config.engines[0]?.url).toBe("http://127.0.0.1:9000");
  });

  test("loads the example without requiring model downloads", async (): Promise<void> => {
    const config: PlatformConfig = await Effect.runPromise(
      loadConfig(await writeTemporaryConfig(), {
        [TestEnvironment.apiKey]: TestApiKey,
      }).pipe(Effect.provide(BunFileSystem.layer)),
    );
    expect(
      config.modelSource.assets?.checkpoints[ExampleCheckpoint.id]?.file,
    ).toBe(ExampleCheckpoint.file);
    expect(config.modelSource.downloads).toEqual([]);
  });

  test("keeps the YAML values when the environment adds no override", async (): Promise<void> => {
    const config: PlatformConfig = await Effect.runPromise(
      loadConfig(await writeTemporaryConfig(), {
        [TestEnvironment.apiKey]: TestApiKey,
      }).pipe(Effect.provide(BunFileSystem.layer)),
    );
    expect(config.server.port).toBe(3000);
    expect(config.engines[0]?.backend).toBe(EngineBackend.cpu);
  });
});

describe("configuration invariants", (): void => {
  test("rejects non HTTP engine endpoints", async (): Promise<void> => {
    const config: PlatformConfig = createPlatformConfigFixture(TestStorageRoot);
    const engine: EngineConfig = getFirstEngineFixture(config);
    const invalidEngine: EngineConfig = {
      ...engine,
      url: UnsupportedEngineUrl,
    };
    expect(await validationFails(validateEngineUrl(invalidEngine))).toBe(true);
  });

  test("rejects duplicate engine identifiers", async (): Promise<void> => {
    const config: PlatformConfig = createPlatformConfigFixture(TestStorageRoot);
    const engine: EngineConfig = getFirstEngineFixture(config);
    const duplicate: EngineConfig = {
      ...engine,
      url: "http://127.0.0.1:18081",
    };
    expect(
      await validationFails(validateUniqueEngineIds([engine, duplicate])),
    ).toBe(true);
  });

  test("rejects public models not assigned to any engine", async (): Promise<void> => {
    const config: PlatformConfig = createPlatformConfigFixture(TestStorageRoot);
    const invalidConfig: PlatformConfig = {
      ...config,
      models: {
        ...config.models,
        [UnassignedModel]: { features: [], maxHeight: 512, maxWidth: 512 },
      },
    };
    expect(await validationFails(validateModelAssignments(invalidConfig))).toBe(
      true,
    );
  });
});
