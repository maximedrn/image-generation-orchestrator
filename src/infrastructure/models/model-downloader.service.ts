import { ConfigService } from "@app/core/config/config.service";
import type {
  ModelDownload,
  ModelsConfig,
  PlatformConfig,
} from "@app/core/config/config.types";
import { ModelDownloadError } from "@app/core/errors/error.types";
import { ServiceTag } from "@app/core/runtime/service.constants";
import { ContentDigest } from "@app/core/security/security.constants";
import {
  ModelDownloadMessage,
  ModelDownloadPolicy,
} from "@app/infrastructure/models/models.constants";
import { HttpClient, type HttpClientResponse } from "@effect/platform";
import { FileSystem } from "@effect/platform/FileSystem";
import { Path } from "@effect/platform/Path";
import { BunPath } from "@effect/platform-bun";
import { Effect, Option, Stream } from "effect";

/** Model provisioning port invoked once before the HTTP listener opens. */
interface ModelDownloaderShape {
  /** Fetches every declared artefact that is not already present. */
  readonly sync: () => Effect.Effect<void, ModelDownloadError>;
}

/**
 * Converts an underlying file or network failure to a model download error.
 *
 * @param {unknown} cause - Original failure.
 * @return {ModelDownloadError} Failure qualified by its model.
 */
type DownloadErrorMapper = (cause: unknown) => ModelDownloadError;

/**
 * Maps any failure raised while fetching one artefact to the typed channel.
 *
 * @param {Pick<ModelDownload, "name">} model - Declared artefact.
 * @param {string} message - Stable operator-facing context.
 * @return {DownloadErrorMapper} Model-specific failure mapper.
 */
const mapDownloadError =
  (model: Pick<ModelDownload, "name">, message: string): DownloadErrorMapper =>
  (cause: unknown): ModelDownloadError =>
    new ModelDownloadError({ cause, message, model: model.name });

/**
 * Streams one artefact to a temporary file, then publishes it atomically.
 *
 * Nothing is buffered in memory: the response body flows straight into the
 * filesystem sink, so multi-gigabyte checkpoints cost a constant amount of RAM.
 *
 * @param {HttpClient.HttpClient} client - Effect HTTP client.
 * @param {FileSystem} fileSystem - Effect filesystem adapter.
 * @param {ModelDownload} model - Declared artefact to fetch.
 * @param {string} targetPath - Final path inside the model directory.
 * @returns {Effect.Effect<void, ModelDownloadError>} Download effect.
 */
const fetchModel = (
  client: HttpClient.HttpClient,
  fileSystem: FileSystem,
  model: ModelDownload,
  targetPath: string,
): Effect.Effect<void, ModelDownloadError> => {
  const temporaryPath: string = `${targetPath}${ModelDownloadPolicy.temporarySuffix}`;
  return Effect.logInfo(ModelDownloadMessage.downloading, {
    model: model.name,
    url: model.url,
  }).pipe(
    Effect.zipRight(client.get(model.url)),
    Effect.mapError(
      mapDownloadError(model, ModelDownloadMessage.requestFailed),
    ),
    Effect.flatMap(
      (
        response: HttpClientResponse.HttpClientResponse,
      ): Effect.Effect<void, ModelDownloadError> =>
        response.status === ModelDownloadPolicy.expectedStatus
          ? response.stream.pipe(
              Stream.run(fileSystem.sink(temporaryPath)),
              Effect.mapError(
                mapDownloadError(model, ModelDownloadMessage.writeFailed),
              ),
            )
          : Effect.fail(
              new ModelDownloadError({
                message: `${ModelDownloadMessage.rejected} ${response.status}`,
                model: model.name,
              }),
            ),
    ),
    Effect.zipRight(matchesDigest(fileSystem, model, temporaryPath)),
    Effect.flatMap(
      (matches: boolean): Effect.Effect<void, ModelDownloadError> =>
        matches
          ? Effect.void
          : Effect.fail(
              new ModelDownloadError({
                message: ModelDownloadMessage.digestMismatch,
                model: model.name,
              }),
            ),
    ),
    Effect.zipRight(
      fileSystem
        .rename(temporaryPath, targetPath)
        .pipe(
          Effect.mapError(
            mapDownloadError(model, ModelDownloadMessage.publishFailed),
          ),
        ),
    ),
    Effect.tapError(
      (): Effect.Effect<void> =>
        fileSystem.remove(temporaryPath).pipe(Effect.ignore),
    ),
    Effect.scoped,
  );
};

/**
 * Fetches an absent asset or replaces a file with an outdated digest.
 *
 * @param {HttpClient.HttpClient} client - Effect HTTP client.
 * @param {FileSystem} fileSystem - Effect filesystem adapter.
 * @param {Path} path - Native path adapter.
 * @param {string} directory - Local model directory.
 * @param {ModelDownload} model - Declared artefact to provision.
 * @returns {Effect.Effect<void, ModelDownloadError>} Idempotent provisioning effect.
 */
const provisionModel = (
  client: HttpClient.HttpClient,
  fileSystem: FileSystem,
  path: Path,
  directory: string,
  model: ModelDownload,
): Effect.Effect<void, ModelDownloadError> => {
  const targetPath: string = path.join(directory, model.name);
  return fileSystem
    .makeDirectory(path.dirname(targetPath), { recursive: true })
    .pipe(
      Effect.zipRight(fileSystem.exists(targetPath)),
      Effect.mapError(
        mapDownloadError(model, ModelDownloadMessage.unreadableDirectory),
      ),
      Effect.flatMap(
        (present: boolean): Effect.Effect<void, ModelDownloadError> =>
          (present && model.verifyExisting
            ? matchesDigest(fileSystem, model, targetPath)
            : Effect.succeed(present)
          ).pipe(
            Effect.flatMap((matches: boolean) =>
              matches
                ? Effect.logInfo(ModelDownloadMessage.skipped, {
                    model: model.name,
                  })
                : fetchModel(client, fileSystem, model, targetPath),
            ),
          ),
      ),
    );
};

/**
 * Computes the SHA-256 digest of a file without ever holding it in memory.
 *
 * Checkpoints are routinely larger than the container's whole memory budget,
 * so the bytes are folded into the hasher chunk by chunk as they are read.
 *
 * @param {FileSystem} fileSystem - Effect filesystem adapter.
 * @param {Pick<ModelDownload, "name">} model - Artefact used for error context.
 * @param {string} path - File to digest.
 * @returns {Effect.Effect<string, ModelDownloadError>} Hexadecimal digest.
 */
const digestFile = (
  fileSystem: FileSystem,
  model: Pick<ModelDownload, "name">,
  path: string,
): Effect.Effect<string, ModelDownloadError> =>
  Effect.suspend((): Effect.Effect<string, ModelDownloadError> => {
    const hasher: Bun.CryptoHasher = new Bun.CryptoHasher(
      ContentDigest.algorithm,
    );
    return fileSystem.stream(path).pipe(
      Stream.runForEach(
        (chunk: Uint8Array): Effect.Effect<void> =>
          Effect.sync((): void => {
            hasher.update(chunk);
          }),
      ),
      Effect.mapError(
        mapDownloadError(model, ModelDownloadMessage.verificationFailed),
      ),
      Effect.map((): string => hasher.digest(ContentDigest.encoding)),
    );
  });

/**
 * Reports whether a file satisfies the declared SHA-256 digest.
 *
 * A model without a declared digest is accepted as-is; there is nothing to
 * check against. Returning a boolean rather than failing lets the caller
 * distinguish "this file is wrong" from "this file could not be read".
 *
 * @param {FileSystem} fileSystem - Effect filesystem adapter.
 * @param {ModelDownload} model - Declared artefact.
 * @param {string} path - File to check.
 * @returns {Effect.Effect<boolean, ModelDownloadError>} Whether the file matches.
 */
const matchesDigest = (
  fileSystem: FileSystem,
  model: ModelDownload,
  path: string,
): Effect.Effect<boolean, ModelDownloadError> =>
  Option.match(Option.fromNullable(model.sha256), {
    onNone: (): Effect.Effect<boolean, ModelDownloadError> =>
      Effect.succeed(true),
    onSome: (expected: string): Effect.Effect<boolean, ModelDownloadError> =>
      digestFile(fileSystem, model, path).pipe(
        Effect.map((actual: string): boolean => actual === expected),
      ),
  });

/**
 * Provisions every declared artefact into the configured model directory.
 *
 * @param {HttpClient.HttpClient} client - Effect HTTP client.
 * @param {FileSystem} fileSystem - Effect filesystem adapter.
 * @param {ModelsConfig} models - Model directory and declared artefacts.
 * @returns {Effect.Effect<void, ModelDownloadError>} Synchronisation effect.
 */
const syncModels = (
  client: HttpClient.HttpClient,
  fileSystem: FileSystem,
  models: ModelsConfig,
): Effect.Effect<void, ModelDownloadError> =>
  models.downloads.length === 0
    ? Effect.void
    : fileSystem.makeDirectory(models.directory, { recursive: true }).pipe(
        Effect.mapError(
          (cause: unknown): ModelDownloadError =>
            new ModelDownloadError({
              cause,
              message: ModelDownloadMessage.unreadableDirectory,
              model: models.directory,
            }),
        ),
        Effect.zipRight(
          Path.pipe(
            Effect.flatMap(
              (path: Path): Effect.Effect<void, ModelDownloadError> =>
                Effect.forEach(
                  models.downloads,
                  (
                    model: ModelDownload,
                  ): Effect.Effect<void, ModelDownloadError> =>
                    provisionModel(
                      client,
                      fileSystem,
                      path,
                      models.directory,
                      model,
                    ),
                  {
                    concurrency: ModelDownloadPolicy.concurrency,
                    discard: true,
                  },
                ),
            ),
            Effect.provide(BunPath.layer),
          ),
        ),
      );

/** Idempotent provisioning of model downloads declared in the configuration. */
class ModelDownloader extends Effect.Service<ModelDownloader>()(
  ServiceTag.modelDownloader,
  {
    effect: Effect.all([ConfigService, FileSystem, HttpClient.HttpClient]).pipe(
      Effect.map(
        ([config, fileSystem, client]: readonly [
          PlatformConfig,
          FileSystem,
          HttpClient.HttpClient,
        ]): ModelDownloaderShape => ({
          sync: (): Effect.Effect<void, ModelDownloadError> =>
            syncModels(client, fileSystem, config.modelSource),
        }),
      ),
    ),
  },
) {}

export type { ModelDownloaderShape };
export {
  digestFile,
  fetchModel,
  ModelDownloader,
  matchesDigest,
  provisionModel,
  syncModels,
};
