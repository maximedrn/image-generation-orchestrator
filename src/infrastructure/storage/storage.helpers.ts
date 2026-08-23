import { StorageError } from "@app/core/errors/error.types";
import { PayloadEncoding } from "@app/core/runtime/runtime.constants";
import { ContentDigest } from "@app/core/security/security.constants";
import { StorageLayout } from "@app/infrastructure/storage/storage.constants";
import { FileSystem } from "@effect/platform/FileSystem";
import { Effect } from "effect";

/** Operator-facing messages one atomic publication may need to report. */
interface PublishMessages {
  readonly publishFailed: string;
  readonly writeFailed: string;
}

/**
 * Converts base64 exchanged with an inference engine to bytes.
 *
 * @param {string} base64 - Base64 payload without a data URL prefix.
 * @returns {Uint8Array} Decoded bytes.
 */
const decodeBase64 = (base64: string): Uint8Array =>
  new Uint8Array(Buffer.from(base64, PayloadEncoding.base64));

/**
 * Converts bytes to the base64 an inference engine expects.
 *
 * @param {Uint8Array} bytes - Raw payload.
 * @returns {string} Base64 payload without a data URL prefix.
 */
const encodeBase64 = (bytes: Uint8Array): string =>
  Buffer.from(bytes).toString(PayloadEncoding.base64);

/**
 * Computes a SHA-256 digest using Bun's native hashing implementation.
 *
 * @param {Uint8Array} bytes - Payload bytes.
 * @returns {string} Lower-case hexadecimal SHA-256 digest.
 */
const computeSha256 = (bytes: Uint8Array): string =>
  new Bun.CryptoHasher(ContentDigest.algorithm)
    .update(bytes)
    .digest(ContentDigest.encoding);

/**
 * Maps storage filesystem errors to the explicit application error channel.
 *
 * @param {string} message - Stable operator-facing context.
 * @returns {(cause: unknown) => StorageError} Mapping function.
 */
const mapStorageError =
  (message: string): ((cause: unknown) => StorageError) =>
  (cause: unknown): StorageError =>
    new StorageError({ cause, message });

/**
 * Appends the offending path to an operator-facing storage message.
 *
 * @param {string} message - Stable operator-facing context.
 * @param {string} path - Path the operation was working on.
 * @returns {string} Message a caller never sees but an operator can act on.
 */
const storageMessage = (message: string, path: string): string =>
  `${message}${StorageLayout.messageSeparator}${path}`;

/**
 * Best-effort removal of a temporary file after a failed publication.
 *
 * Cleanup failures are intentionally ignored so the original storage failure
 * remains the only error exposed to callers.
 *
 * @param {FileSystem} fileSystem - Effect filesystem adapter.
 * @param {string} temporaryPath - Temporary file path to remove.
 * @returns {Effect.Effect<void>} Best-effort cleanup effect.
 */
const removeTemporaryFile = (
  fileSystem: FileSystem,
  temporaryPath: string,
): Effect.Effect<void> =>
  fileSystem
    .remove(temporaryPath)
    .pipe(Effect.catchAll((): Effect.Effect<void> => Effect.void));

/**
 * Builds the temporary path a publication writes before it renames.
 *
 * The random segment keeps two concurrent writers of the same final path from
 * clobbering each other's partial file.
 *
 * @param {string} finalPath - Path the file will be published at.
 * @returns {string} Unique temporary path beside the final one.
 */
const temporaryPathFor = (finalPath: string): string =>
  `${finalPath}${StorageLayout.extensionSeparator}${crypto.randomUUID()}${StorageLayout.temporarySuffix}`;

/**
 * Writes bytes to a temporary file and publishes them with a single rename.
 *
 * A reader therefore never observes a partially written file: the path either
 * does not exist or holds the complete payload.
 *
 * @param {FileSystem} fileSystem - Effect filesystem adapter.
 * @param {string} finalPath - Path the file is published at.
 * @param {Uint8Array} bytes - Payload to persist.
 * @param {PublishMessages} messages - Operator-facing failure messages.
 * @returns {Effect.Effect<void, StorageError>} Atomic publication effect.
 */
const publishFile = (
  fileSystem: FileSystem,
  finalPath: string,
  bytes: Uint8Array,
  messages: PublishMessages,
): Effect.Effect<void, StorageError> => {
  const temporaryPath: string = temporaryPathFor(finalPath);
  return fileSystem.writeFile(temporaryPath, bytes).pipe(
    Effect.mapError(
      mapStorageError(storageMessage(messages.writeFailed, temporaryPath)),
    ),
    Effect.zipRight(
      fileSystem
        .rename(temporaryPath, finalPath)
        .pipe(
          Effect.mapError(
            mapStorageError(storageMessage(messages.publishFailed, finalPath)),
          ),
        ),
    ),
    Effect.tapError(
      (): Effect.Effect<void> => removeTemporaryFile(fileSystem, temporaryPath),
    ),
  );
};

export type { PublishMessages };
export {
  computeSha256,
  decodeBase64,
  encodeBase64,
  mapStorageError,
  publishFile,
  removeTemporaryFile,
  storageMessage,
  temporaryPathFor,
};
