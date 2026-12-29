import { afterEach, describe, expect, test } from "bun:test";
import { ConfigEnvironment } from "@app/core/config/config.constants";
import {
  ConfigService,
  ConfigServiceLive,
  loadConfig,
} from "@app/core/config/config.service";
import type { PlatformConfig } from "@app/core/config/config.types";
import type { ConfigError } from "@app/core/errors/error.types";
import { BunFileSystem } from "@effect/platform-bun";
import { TestCaller, TestTempRoot } from "@test/fixtures/test.constants";
import { Effect, Either, Layer } from "effect";

/** Environment variable names driven by these tests. */
const EnvironmentName = {
  apiKey: TestCaller.apiKeyVariable,
} as const;

/** Additional receiver configured through the environment overlay. */
const CallbackEndpoint = {
  receiver: "https://callbacks.example.test/generation",
} as const;

/** Directory suffix kept inside the temporary root of the test process. */
const ConfigStorage = { suffix: "/platform-wiring" } as const;

/** Checkpoint documented in the minimal configuration below. */
const ConfigCheckpoint = {
  digest: "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
  file: "checkpoints/demo-model.safetensors",
  first: 0,
} as const;

/**
 * Minimal but complete YAML document accepted by the platform schema.
 *
 * Numbers are written without the `1_000` separators TypeScript allows: YAML
 * has no such syntax and decodes them as strings, which the schema then
 * rejects for the wrong reason.
 */
const ValidConfigDocument: string = `
assets:
  checkpoints:
    demo-model:
      file: "${ConfigCheckpoint.file}"
      url: "https://example.invalid/demo.safetensors"
      sha256: "${ConfigCheckpoint.digest}"
  controlnets: {}
  guides: {}
server:
  host: "127.0.0.1"
  port: 3000
  bodyLimitBytes: 1048576
security:
  auth: "bearer"
callbacks:
  keyId: "v1"
  maxAttempts: 3
  pollIntervalMs: 50
  publicBaseUrl: "https://results.test"
  retryBackoffSeconds: 1
  timeoutSeconds: 5
storage:
  inputRetentionHours: 24
  root: ${JSON.stringify(TestTempRoot + ConfigStorage.suffix)}
queue:
  leaseSeconds: 120
  maxAttempts: 3
  maxQueuedJobs: 10
  maxRunningJobs: 1
  pollIntervalMs: 50
  recoveryIntervalSeconds: 5
rateLimit:
  maxRequests: 10
  maxTrackedClients: 100
  windowSeconds: 60
catalog:
  refreshSeconds: 30
limits:
  maxBatch: 4
  maxHeight: 2048
  maxImageBytes: 16777216
  maxInputBytes: 65536
  maxInputPixels: 4194304
  maxJobCost: 134217728
  maxLoras: 8
  maxPixels: 4194304
  maxReferenceImages: 4
  maxSteps: 80
  maxWidth: 2048
models:
  demo-model:
    maxHeight: 2048
    maxWidth: 2048
engines:
  - id: "engine-a"
    backend: "cpu"
    provider: "stable-diffusion-cpp"
    url: "http://127.0.0.1:18080"
    maxConcurrent: 1
    requestTimeoutSeconds: 1
    models: ["demo-model"]
    circuitBreaker:
      cooldownSeconds: 30
      failureThreshold: 3
`;

/** Temporary files created by the running test. */
const TemporaryPaths: string[] = [];

/**
 * Builds the environment overlay without literal screaming-snake keys.
 *
 * @returns {Record<string, string>} Environment map driving the overlay.
 */
const overlayEnvironment = (): Record<string, string> => {
  const environment: Record<string, string> = {};
  environment[EnvironmentName.apiKey] = "overlay-secret";
  environment[ConfigEnvironment.callbackUrl] = CallbackEndpoint.receiver;
  return environment;
};

afterEach(async (): Promise<void> => {
  for (const path of TemporaryPaths.splice(0)) {
    await Bun.file(path)
      .delete()
      .catch((): void => undefined);
  }
});

describe("live configuration layer", (): void => {
  test("loads the document named by the environment", async (): Promise<void> => {
    const path: string = `${TestTempRoot}/platform-wiring-${crypto.randomUUID()}.yaml`;
    await Bun.write(path, ValidConfigDocument);
    TemporaryPaths.push(path);
    const previousPath: string | undefined =
      Bun.env[ConfigEnvironment.configPath];
    const previousKey: string | undefined = Bun.env[EnvironmentName.apiKey];
    Bun.env[ConfigEnvironment.configPath] = path;
    Bun.env[EnvironmentName.apiKey] = "wiring-secret";
    const loaded: Either.Either<PlatformConfig, ConfigError> =
      await Effect.runPromise(
        Effect.either(
          ConfigService.pipe(
            Effect.provide(
              ConfigServiceLive.pipe(Layer.provide(BunFileSystem.layer)),
            ),
          ),
        ),
      );
    Bun.env[ConfigEnvironment.configPath] = previousPath;
    Bun.env[EnvironmentName.apiKey] = previousKey;
    expect(Either.isRight(loaded)).toBe(true);
    if (Either.isRight(loaded)) {
      expect(loaded.right.security.apiKey).toBe("wiring-secret");
      expect(loaded.right.engines).toHaveLength(1);
    }
  });

  test("attaches a declared digest to the matching model download", async (): Promise<void> => {
    const path: string = `${TestTempRoot}/platform-wiring-${crypto.randomUUID()}.yaml`;
    await Bun.write(path, ValidConfigDocument);
    TemporaryPaths.push(path);
    const loaded: Either.Either<PlatformConfig, ConfigError> =
      await Effect.runPromise(
        Effect.either(loadConfig(path, overlayEnvironment())).pipe(
          Effect.provide(BunFileSystem.layer),
        ),
      );
    expect(Either.isRight(loaded)).toBe(true);
    if (Either.isRight(loaded)) {
      expect(loaded.right.modelSource.downloads).toHaveLength(1);
      expect(
        loaded.right.modelSource.downloads[ConfigCheckpoint.first]?.name,
      ).toBe(ConfigCheckpoint.file);
      expect(loaded.right.callbacks.allowedUrls).toEqual([
        CallbackEndpoint.receiver,
      ]);
      expect(loaded.right.modelSource.downloads[0]?.sha256).toBe(
        "a".repeat(64),
      );
    }
  });
});
