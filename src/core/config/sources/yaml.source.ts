import { ConfigMessage } from "@app/core/config/config.constants";
import {
  type PlatformConfigFile,
  PlatformConfigFileSchema,
} from "@app/core/config/schema/platform.schema";
import { ConfigError } from "@app/core/errors/error.types";
import {
  PayloadEncoding,
  SchemaParseOption,
} from "@app/core/runtime/runtime.constants";
import { FileSystem } from "@effect/platform/FileSystem";
import { Effect, Schema } from "effect";
import { parse as parseYaml } from "yaml";

/**
 * Parses the YAML settings without disclosing invalid document content.
 * @param {string} raw - Configuration document.
 * @return {Effect.Effect<PlatformConfigFile, ConfigError>} Validated settings.
 */
const decodeConfigYaml = (
  raw: string,
): Effect.Effect<PlatformConfigFile, ConfigError> =>
  Effect.try({
    /**
     * Hides the contents of the invalid YAML.
     * @return {ConfigError} Safe error.
     */
    catch: (): ConfigError =>
      new ConfigError({ message: ConfigMessage.invalidYaml }),
    /**
     * Decodes the selected YAML document.
     * @return {unknown} Value to validate.
     */
    try: (): unknown => parseYaml(raw),
  }).pipe(
    Effect.flatMap(
      (parsed: unknown): Effect.Effect<PlatformConfigFile, ConfigError> =>
        Schema.decodeUnknown(PlatformConfigFileSchema, {
          onExcessProperty: SchemaParseOption.rejectExcessProperty,
        })(parsed).pipe(
          Effect.mapError(
            (): ConfigError =>
              new ConfigError({ message: ConfigMessage.validationFailed }),
          ),
        ),
    ),
  );

/**
 * Loads the optional local structural configuration file.
 * @param {string} path - YAML file path.
 * @return {Effect.Effect<PlatformConfigFile, ConfigError, FileSystem>}
 */
const readConfigFile = (
  path: string,
): Effect.Effect<PlatformConfigFile, ConfigError, FileSystem> =>
  FileSystem.pipe(
    Effect.flatMap(
      (fileSystem: FileSystem): Effect.Effect<string, ConfigError> =>
        fileSystem.readFileString(path, PayloadEncoding.utf8).pipe(
          Effect.mapError(
            (cause: unknown): ConfigError =>
              new ConfigError({
                cause,
                message: `${ConfigMessage.unreadableFile}: ${path}`,
              }),
          ),
        ),
    ),
    Effect.flatMap(decodeConfigYaml),
  );

export { decodeConfigYaml, readConfigFile };
