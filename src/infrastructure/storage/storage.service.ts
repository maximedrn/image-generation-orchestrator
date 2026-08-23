import { ConfigService } from "@app/core/config/config.service";
import type { PlatformConfig } from "@app/core/config/config.types";
import { StorageError } from "@app/core/errors/error.types";
import { ServiceTag } from "@app/core/runtime/service.constants";
import {
  StorageLayout,
  StorageMessage,
} from "@app/infrastructure/storage/storage.constants";
import {
  computeSha256,
  decodeBase64,
  mapStorageError,
  publishFile,
  storageMessage,
} from "@app/infrastructure/storage/storage.helpers";
import type {
  ResultStorageShape,
  StoredResult,
} from "@app/infrastructure/storage/storage.interface";
import {
  OutputExtension,
  OutputMimeType,
} from "@app/modules/jobs/job.constants";
import type { JobResult, OutputFormatValue } from "@app/modules/jobs/job.types";
import { FileSystem } from "@effect/platform/FileSystem";
import { Effect, Stream } from "effect";

/**
 * Reads one stored result as a streaming response.
 *
 * @param {FileSystem} fileSystem - Effect filesystem adapter.
 * @param {JobResult} metadata - Durable result metadata.
 * @returns {Effect.Effect<StoredResult, StorageError>} Streaming stored result.
 */
const readStoredResult = (
  fileSystem: FileSystem,
  metadata: JobResult,
): Effect.Effect<StoredResult, StorageError> =>
  Effect.gen(function* readStoredResultEffect() {
    const exists: boolean = yield* fileSystem
      .exists(metadata.path)
      .pipe(
        Effect.mapError(
          mapStorageError(
            storageMessage(StorageMessage.accessFailed, metadata.path),
          ),
        ),
      );
    if (!exists) {
      return yield* Effect.fail(
        new StorageError({
          message: storageMessage(StorageMessage.missingFile, metadata.path),
        }),
      );
    }
    const stream: ReadableStream<Uint8Array> =
      yield* Stream.toReadableStreamEffect(
        fileSystem
          .stream(metadata.path)
          .pipe(
            Stream.mapError(
              mapStorageError(
                storageMessage(StorageMessage.streamFailed, metadata.path),
              ),
            ),
          ),
      );
    return { metadata, stream };
  });

/**
 * Removes one published result file.
 *
 * @param {FileSystem} fileSystem - Effect filesystem adapter.
 * @param {JobResult} metadata - Durable result metadata identifying the file.
 * @returns {Effect.Effect<void, StorageError>} Removal effect.
 */
const removeStoredResult = (
  fileSystem: FileSystem,
  metadata: JobResult,
): Effect.Effect<void, StorageError> =>
  fileSystem
    .remove(metadata.path)
    .pipe(
      Effect.mapError(
        mapStorageError(
          storageMessage(StorageMessage.removeFailed, metadata.path),
        ),
      ),
    );

/**
 * Atomically persists one base64 engine result and returns durable metadata.
 *
 * @param {PlatformConfig} config - Resolved platform configuration.
 * @param {FileSystem} fileSystem - Effect filesystem adapter.
 * @param {string} jobId - Owning job identifier.
 * @param {number} index - Result index inside the generated batch.
 * @param {OutputFormatValue} outputFormat - Requested output format.
 * @param {string} base64 - Engine result payload.
 * @returns {Effect.Effect<JobResult, StorageError>} Persisted result metadata.
 */
const writeStoredResult = (
  config: PlatformConfig,
  fileSystem: FileSystem,
  jobId: string,
  index: number,
  outputFormat: OutputFormatValue,
  base64: string,
): Effect.Effect<JobResult, StorageError> =>
  Effect.gen(function* writeStoredResultEffect() {
    const resultDirectory: string = `${config.storage.root}${StorageLayout.pathSeparator}${StorageLayout.resultsDirectory}${StorageLayout.pathSeparator}${jobId}`;
    const extension: string = OutputExtension[outputFormat];
    const finalPath: string = `${resultDirectory}${StorageLayout.pathSeparator}${index}${StorageLayout.extensionSeparator}${extension}`;
    const bytes: Uint8Array = decodeBase64(base64);
    yield* fileSystem
      .makeDirectory(resultDirectory, { recursive: true })
      .pipe(
        Effect.mapError(
          mapStorageError(
            storageMessage(
              StorageMessage.createDirectoryFailed,
              resultDirectory,
            ),
          ),
        ),
      );
    yield* publishFile(fileSystem, finalPath, bytes, {
      publishFailed: StorageMessage.publishFailed,
      writeFailed: StorageMessage.writeFailed,
    });
    return {
      index,
      jobId,
      mimeType: OutputMimeType[outputFormat],
      path: finalPath,
      sha256: computeSha256(bytes),
      sizeBytes: bytes.byteLength,
    };
  });

/**
 * Builds the local atomic-file storage implementation.
 *
 * @param {PlatformConfig} config - Resolved platform config.
 * @param {FileSystem} fileSystem - Effect filesystem adapter.
 * @returns {ResultStorageShape} Storage implementation.
 */
const createResultStorage = (
  config: PlatformConfig,
  fileSystem: FileSystem,
): ResultStorageShape => ({
  read: (metadata: JobResult): Effect.Effect<StoredResult, StorageError> =>
    readStoredResult(fileSystem, metadata),
  remove: (metadata: JobResult): Effect.Effect<void, StorageError> =>
    removeStoredResult(fileSystem, metadata),
  writeBase64: (
    jobId: string,
    index: number,
    outputFormat: OutputFormatValue,
    base64: string,
  ): Effect.Effect<JobResult, StorageError> =>
    writeStoredResult(config, fileSystem, jobId, index, outputFormat, base64),
});

/** Local atomic-file storage for generated results. */
class ResultStorage extends Effect.Service<ResultStorage>()(
  ServiceTag.resultStorage,
  {
    effect: Effect.all([ConfigService, FileSystem]).pipe(
      Effect.map(
        ([config, fileSystem]: readonly [
          PlatformConfig,
          FileSystem,
        ]): ResultStorageShape => createResultStorage(config, fileSystem),
      ),
    ),
  },
) {}

export {
  createResultStorage,
  ResultStorage,
  readStoredResult,
  removeStoredResult,
  writeStoredResult,
};
