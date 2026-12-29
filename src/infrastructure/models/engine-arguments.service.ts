import type {
  EngineConfig,
  ModelsConfig,
  PlatformConfig,
} from "@app/core/config/config.types";
import {
  listModelAssets,
  type ModelAsset,
  type ModelAssets,
} from "@app/core/config/schema/model-assets.schema";
import { ModelDownloadError } from "@app/core/errors/error.types";
import { digestFile } from "@app/infrastructure/models/model-downloader.service";
import {
  EngineArgument,
  EngineStartupFile,
  ModelDownloadMessage,
} from "@app/infrastructure/models/models.constants";
import type { PlatformError } from "@effect/platform/Error";
import { FileSystem } from "@effect/platform/FileSystem";
import { Path } from "@effect/platform/Path";
import { Effect, type Scope } from "effect";

/** Failures while resolving assets and publishing the engine arguments. */
type StartupError = PlatformError | ModelDownloadError;

/** Filesystem and path services used to prepare the engine. */
type StartupContext = FileSystem | Path;

/** Scoped operation that writes the engine argument file. */
type StartupPublication = Effect.fn.Return<
  void,
  StartupError,
  StartupContext | Scope.Scope
>;

/**
 * Publishes the startup arguments consumed by the bundled engine.
 *
 * @param {PlatformConfig} config - Resolved engine and catalog settings.
 * @param {string} destination - Startup argument file.
 * @return {Effect.Effect<void, StartupError, StartupContext>} Publication.
 */
const publishEngineArguments = (
  config: PlatformConfig,
  destination: string,
): Effect.Effect<void, StartupError, StartupContext> =>
  Effect.gen(
    /**
     * Verifies assets and replaces the shared engine argument file.
     * @return {StartupPublication} Scoped publication of engine arguments.
     */
    function* publishArguments(): StartupPublication {
      const fileSystem: FileSystem = yield* FileSystem;
      const path: Path = yield* Path;
      const source: ModelsConfig = config.modelSource;
      const assets: ModelAssets | undefined = source.assets;
      const directory: string = source.directory;
      const engine: EngineConfig | undefined =
        config.engines[EngineStartupFile.firstEngine];
      if (!(assets && engine)) {
        return yield* new ModelDownloadError({
          message: ModelDownloadMessage.invalidEngineSelection,
          model: directory,
        });
      }
      for (const asset of listModelAssets(assets)) {
        const file: string = asset.file;
        const location: string = path.join(directory, file);
        if (!(yield* fileSystem.exists(location))) {
          return yield* new ModelDownloadError({
            message: ModelDownloadMessage.missingLocalAsset,
            model: file,
          });
        }
        if (!asset.url) {
          const digest: string = yield* digestFile(
            fileSystem,
            { name: file },
            location,
          );
          if (digest !== asset.sha256.toLowerCase()) {
            return yield* new ModelDownloadError({
              message: ModelDownloadMessage.digestMismatch,
              model: file,
            });
          }
        }
      }

      const argumentsList: readonly string[] = [
        EngineArgument.modelDirectory,
        EngineArgument.catalog,
        EngineArgument.listenIp,
        EngineStartupFile.bindAddress,
        EngineArgument.listenPort,
        EngineStartupFile.port,
        EngineArgument.cors,
        new URL(engine.url).origin,
        EngineArgument.vaeTiling,
        ...Object.entries(assets.controlnets).flatMap(
          (entry: readonly [string, ModelAsset]): readonly string[] => [
            EngineArgument.namedControlnet,
            `${entry[EngineStartupFile.nameIndex]}${EngineStartupFile.namedModelSeparator}${path.join(directory, entry[EngineStartupFile.assetIndex].file)}`,
          ],
        ),
      ];
      const temporary: string = yield* fileSystem.makeTempFileScoped({
        directory: path.dirname(destination),
      });
      yield* fileSystem.writeFileString(
        temporary,
        `${argumentsList.join(EngineStartupFile.lineEnding)}${EngineStartupFile.lineEnding}`,
        {
          mode: EngineStartupFile.mode,
        },
      );
      yield* fileSystem.chmod(temporary, EngineStartupFile.mode);
      yield* fileSystem.rename(temporary, destination);
    },
  ).pipe(Effect.scoped);

export { publishEngineArguments };
