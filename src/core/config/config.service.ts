import {
  ConfigDefaults,
  ConfigEnvironment,
} from "@app/core/config/config.constants";
import { mergeConfig } from "@app/core/config/config.mapping";
import type {
  ConfigOverlay,
  PlatformConfig,
} from "@app/core/config/config.types";
import { validatePlatformConfig } from "@app/core/config/config.validation";
import type { PlatformConfigFile } from "@app/core/config/schema/platform.schema";
import { readConfigOverlay } from "@app/core/config/sources/environment.overlay";
import { VaultKey } from "@app/core/config/sources/infisical/vault.constants";
import { resolveStartupEnvironment } from "@app/core/config/sources/infisical/vault.gateway";
import {
  decodeConfigYaml,
  readConfigFile,
} from "@app/core/config/sources/yaml.source";
import type { ConfigError } from "@app/core/errors/error.types";
import { ServiceTag } from "@app/core/runtime/service.constants";
import type { FileSystem } from "@effect/platform/FileSystem";
import { Context, Effect, Layer, Option } from "effect";

/** Environment values provided at startup. */
type StartupEnvironment = Readonly<Record<string, string | undefined>>;
/** Effect that resolves the configuration before opening resources. */
type RuntimeConfig = Effect.Effect<PlatformConfig, ConfigError, FileSystem>;

/** Effect Context tag carrying the immutable resolved configuration. */
class ConfigService extends Context.Tag(ServiceTag.configService)<
  ConfigService,
  PlatformConfig
>() {}

/**
 * Loads, validates and resolves the complete platform configuration.
 *
 * @param {string} path - YAML file path.
 * @param {StartupEnvironment} environment - Startup inputs.
 * @return {RuntimeConfig} Configuration loading effect.
 */
const loadConfig = (
  path: string,
  environment: StartupEnvironment,
): RuntimeConfig => {
  const document: Option.Option<string> = Option.fromNullable(
    environment[VaultKey.yaml],
  );
  const input: Effect.Effect<PlatformConfigFile, ConfigError, FileSystem> =
    Option.isSome(document)
      ? decodeConfigYaml(document.value)
      : readConfigFile(path);
  return input.pipe(
    Effect.flatMap(
      (
        decoded: PlatformConfigFile,
      ): Effect.Effect<PlatformConfig, ConfigError> =>
        readConfigOverlay(decoded, environment).pipe(
          Effect.map(
            (overlay: ConfigOverlay): PlatformConfig =>
              mergeConfig(decoded, overlay),
          ),
        ),
    ),
    Effect.tap(validatePlatformConfig),
  );
};

/**
 * Resolves the selected config source before opening application resources.
 * @param {StartupEnvironment} environment - Startup inputs.
 * @return {RuntimeConfig} Configuration loading effect.
 */
const loadStartupConfig = (
  environment: StartupEnvironment,
): Effect.Effect<PlatformConfig, ConfigError, FileSystem> =>
  resolveStartupEnvironment(environment).pipe(
    Effect.flatMap(
      (
        resolved: StartupEnvironment,
      ): Effect.Effect<PlatformConfig, ConfigError, FileSystem> =>
        loadConfig(
          resolved[ConfigEnvironment.configPath] ?? ConfigDefaults.path,
          resolved,
        ),
    ),
  );

/** Live configuration layer backed by the selected startup source. */
const ConfigServiceLive: Layer.Layer<ConfigService, ConfigError, FileSystem> =
  Layer.effect(
    ConfigService,
    Effect.suspend(
      (): Effect.Effect<PlatformConfig, ConfigError, FileSystem> =>
        loadStartupConfig(Bun.env),
    ),
  );

export { ConfigService, ConfigServiceLive, loadConfig, loadStartupConfig };
