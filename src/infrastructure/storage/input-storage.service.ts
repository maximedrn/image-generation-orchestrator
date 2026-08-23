import { ConfigService } from "@app/core/config/config.service";
import type { PlatformConfig } from "@app/core/config/config.types";
import { StorageError } from "@app/core/errors/error.types";
import { ServiceTag } from "@app/core/runtime/service.constants";
import type { ProbedImage } from "@app/infrastructure/storage/image-probe.helpers";
import type { InputStorageShape } from "@app/infrastructure/storage/input-storage.interface";
import {
  InputStorageMessage,
  StorageLayout,
} from "@app/infrastructure/storage/storage.constants";
import {
  computeSha256,
  encodeBase64,
  mapStorageError,
  publishFile,
  storageMessage,
} from "@app/infrastructure/storage/storage.helpers";
import type {
  InputImage,
  StoredInputFile,
} from "@app/modules/images/image.types";
import {
  OutputExtension,
  OutputMimeType,
} from "@app/modules/jobs/job.constants";
import { FileSystem } from "@effect/platform/FileSystem";
import { Effect } from "effect";

/**
 * Builds the directory uploaded inputs are published under.
 *
 * @param {PlatformConfig} config - Resolved platform configuration.
 * @returns {string} Absolute input directory.
 */
const inputDirectory = (config: PlatformConfig): string =>
  `${config.storage.root}${StorageLayout.pathSeparator}${StorageLayout.inputsDirectory}`;

/**
 * Reads one stored input as the base64 every engine takes its images in.
 *
 * Uploads are bounded by `limits.maxImageBytes`, so a whole input fits in
 * memory by construction and there is nothing to stream: the engine protocol
 * needs the complete payload in one JSON field anyway.
 *
 * @param {FileSystem} fileSystem - Effect filesystem adapter.
 * @param {InputImage} image - Durable input metadata.
 * @returns {Effect.Effect<string, StorageError>} Base64 payload.
 */
const readStoredInput = (
  fileSystem: FileSystem,
  image: InputImage,
): Effect.Effect<string, StorageError> =>
  fileSystem.readFile(image.path).pipe(
    Effect.mapError(
      mapStorageError(
        storageMessage(InputStorageMessage.readFailed, image.path),
      ),
    ),
    Effect.map((bytes: Uint8Array): string => encodeBase64(bytes)),
  );

/**
 * Removes one published input file.
 *
 * @param {FileSystem} fileSystem - Effect filesystem adapter.
 * @param {InputImage} image - Durable input metadata identifying the file.
 * @returns {Effect.Effect<void, StorageError>} Removal effect.
 */
const removeStoredInput = (
  fileSystem: FileSystem,
  image: InputImage,
): Effect.Effect<void, StorageError> =>
  fileSystem
    .remove(image.path)
    .pipe(
      Effect.mapError(
        mapStorageError(
          storageMessage(InputStorageMessage.removeFailed, image.path),
        ),
      ),
    );

/**
 * Atomically publishes one uploaded payload under the input directory.
 *
 * The extension comes from the probed container rather than the declared media
 * type, so what is on disk always matches what is actually in the file.
 *
 * @param {PlatformConfig} config - Resolved platform configuration.
 * @param {FileSystem} fileSystem - Effect filesystem adapter.
 * @param {string} id - Identifier assigned to the upload.
 * @param {ProbedImage} probed - Container and dimensions read from the payload.
 * @param {Uint8Array} bytes - Uploaded payload.
 * @returns {Effect.Effect<StoredInputFile, StorageError>} Published file.
 */
const writeStoredInput = (
  config: PlatformConfig,
  fileSystem: FileSystem,
  id: string,
  probed: ProbedImage,
  bytes: Uint8Array,
): Effect.Effect<StoredInputFile, StorageError> =>
  Effect.gen(function* writeStoredInputEffect() {
    const directory: string = inputDirectory(config);
    const finalPath: string = `${directory}${StorageLayout.pathSeparator}${id}${StorageLayout.extensionSeparator}${OutputExtension[probed.format]}`;
    yield* fileSystem
      .makeDirectory(directory, { recursive: true })
      .pipe(
        Effect.mapError(
          mapStorageError(
            storageMessage(
              InputStorageMessage.createDirectoryFailed,
              directory,
            ),
          ),
        ),
      );
    yield* publishFile(fileSystem, finalPath, bytes, {
      publishFailed: InputStorageMessage.publishFailed,
      writeFailed: InputStorageMessage.writeFailed,
    });
    return {
      mimeType: OutputMimeType[probed.format],
      path: finalPath,
      sha256: computeSha256(bytes),
      sizeBytes: bytes.byteLength,
    };
  });

/**
 * Builds the local atomic-file storage implementation for uploaded inputs.
 *
 * @param {PlatformConfig} config - Resolved platform config.
 * @param {FileSystem} fileSystem - Effect filesystem adapter.
 * @returns {InputStorageShape} Storage implementation.
 */
const createInputStorage = (
  config: PlatformConfig,
  fileSystem: FileSystem,
): InputStorageShape => ({
  readBase64: (image: InputImage): Effect.Effect<string, StorageError> =>
    readStoredInput(fileSystem, image),
  remove: (image: InputImage): Effect.Effect<void, StorageError> =>
    removeStoredInput(fileSystem, image),
  write: (
    id: string,
    probed: ProbedImage,
    bytes: Uint8Array,
  ): Effect.Effect<StoredInputFile, StorageError> =>
    writeStoredInput(config, fileSystem, id, probed, bytes),
});

/** Local atomic-file storage for uploaded generation inputs. */
class InputStorage extends Effect.Service<InputStorage>()(
  ServiceTag.inputStorage,
  {
    effect: Effect.all([ConfigService, FileSystem]).pipe(
      Effect.map(
        ([config, fileSystem]: readonly [
          PlatformConfig,
          FileSystem,
        ]): InputStorageShape => createInputStorage(config, fileSystem),
      ),
    ),
  },
) {}

export {
  createInputStorage,
  InputStorage,
  inputDirectory,
  readStoredInput,
  removeStoredInput,
  writeStoredInput,
};
