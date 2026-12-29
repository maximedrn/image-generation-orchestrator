import { ConfigService } from "@app/core/config/config.service";
import type { PlatformConfig } from "@app/core/config/config.types";
import {
  type DatabaseError,
  InvalidRequestError,
  LimitExceededError,
  type StorageError,
} from "@app/core/errors/error.types";
import { ServiceTag } from "@app/core/runtime/service.constants";
import { RateLimiter } from "@app/core/security/rate-limit.service";
import type { RateLimiterShape } from "@app/core/security/security.interface";
import { InputRepository } from "@app/infrastructure/database/repository/inputs/input-repository.service";
import type { ProbedImage } from "@app/infrastructure/storage/image-probe.helpers";
import { probeImage } from "@app/infrastructure/storage/image-probe.helpers";
import type { InputStorageShape } from "@app/infrastructure/storage/input-storage.interface";
import { InputStorage } from "@app/infrastructure/storage/input-storage.service";
import {
  ImageIdPrefix,
  ImageMessage,
} from "@app/modules/images/image.constants";
import type {
  ImageServiceError,
  ImageServiceShape,
  InputRepositoryShape,
} from "@app/modules/images/image.interface";
import type {
  InputImage,
  InputImageResponse,
  StoredInputFile,
} from "@app/modules/images/image.types";
import { JobLimitName } from "@app/modules/jobs/job.constants";
import { currentIsoTimestamp } from "@app/modules/jobs/job.factory";
import { Effect, Option } from "effect";

/**
 * Strips the on-disk location from durable upload metadata.
 *
 * @param {InputImage} image - Durable upload metadata.
 * @returns {InputImageResponse} Public representation.
 */
const toInputImageResponse = (image: InputImage): InputImageResponse => ({
  createdAt: image.createdAt,
  height: image.height,
  id: image.id,
  mimeType: image.mimeType,
  sha256: image.sha256,
  sizeBytes: image.sizeBytes,
  width: image.width,
});

/**
 * Accepts an upload only if it is a readable image within the deployment bounds.
 *
 * The container is read from the payload rather than from the declared media
 * type, so a caller cannot have arbitrary bytes stored under an image name and
 * then handed to an engine.
 *
 * @param {PlatformConfig} config - Runtime guardrails.
 * @param {Uint8Array} bytes - Uploaded payload.
 * @returns {Effect.Effect<ProbedImage, InvalidRequestError | LimitExceededError>} Probed image.
 */
const validateUpload = (
  config: PlatformConfig,
  bytes: Uint8Array,
): Effect.Effect<ProbedImage, InvalidRequestError | LimitExceededError> => {
  if (bytes.byteLength === 0) {
    return Effect.fail(
      new InvalidRequestError({ message: ImageMessage.empty }),
    );
  }
  if (bytes.byteLength > config.limits.maxImageBytes) {
    return Effect.fail(
      new LimitExceededError({
        limit: JobLimitName.imageBytes,
        message: ImageMessage.imageBytesExceeded,
      }),
    );
  }
  return Option.match(probeImage(bytes), {
    onNone: (): Effect.Effect<
      ProbedImage,
      InvalidRequestError | LimitExceededError
    > =>
      Effect.fail(
        new InvalidRequestError({ message: ImageMessage.unreadable }),
      ),
    onSome: (
      probed: ProbedImage,
    ): Effect.Effect<ProbedImage, LimitExceededError> =>
      probed.width * probed.height <= config.limits.maxInputPixels
        ? Effect.succeed(probed)
        : Effect.fail(
            new LimitExceededError({
              limit: JobLimitName.inputPixels,
              message: ImageMessage.inputPixelsExceeded,
            }),
          ),
  });
};

/**
 * Publishes one upload and registers it, removing the file if that fails.
 *
 * @param {InputRepositoryShape} repository - Upload registry.
 * @param {InputStorageShape} storage - Local input storage.
 * @param {ProbedImage} probed - Container and dimensions read from the payload.
 * @param {Uint8Array} bytes - Uploaded payload.
 * @returns {Effect.Effect<InputImage, DatabaseError | StorageError>} Registered upload.
 */
const persistUpload = (
  repository: InputRepositoryShape,
  storage: InputStorageShape,
  probed: ProbedImage,
  bytes: Uint8Array,
): Effect.Effect<InputImage, DatabaseError | StorageError> =>
  Effect.gen(function* persistUploadEffect() {
    const id: string = `${ImageIdPrefix}${crypto.randomUUID()}`;
    const file: StoredInputFile = yield* storage.write(id, probed, bytes);
    const image: InputImage = {
      createdAt: yield* currentIsoTimestamp(),
      height: probed.height,
      id,
      mimeType: file.mimeType,
      path: file.path,
      sha256: file.sha256,
      sizeBytes: file.sizeBytes,
      width: probed.width,
    };
    yield* repository.create(image).pipe(
      // An unregistered file is invisible to retention, so it would sit under
      // the storage root forever with nothing able to reference or remove it.
      Effect.tapError(
        (): Effect.Effect<void> => storage.remove(image).pipe(Effect.ignore),
      ),
    );
    return image;
  });

/**
 * Rate-limits, validates, stores and registers one uploaded image.
 *
 * @param {PlatformConfig} config - Runtime guardrails.
 * @param {InputRepositoryShape} repository - Upload registry.
 * @param {InputStorageShape} storage - Local input storage.
 * @param {RateLimiterShape} rateLimiter - Admission rate limiter.
 * @param {Uint8Array} bytes - Uploaded payload.
 * @param {string} clientKey - Rate-limit key.
 * @returns {Effect.Effect<InputImageResponse, ImageServiceError>} Public upload.
 */
const uploadImage = (
  config: PlatformConfig,
  repository: InputRepositoryShape,
  storage: InputStorageShape,
  rateLimiter: RateLimiterShape,
  bytes: Uint8Array,
  clientKey: string,
): Effect.Effect<InputImageResponse, ImageServiceError> =>
  rateLimiter.consume(clientKey).pipe(
    Effect.zipRight(validateUpload(config, bytes)),
    Effect.flatMap(
      (probed: ProbedImage): Effect.Effect<InputImage, ImageServiceError> =>
        persistUpload(repository, storage, probed, bytes),
    ),
    Effect.map(toInputImageResponse),
  );

/**
 * Builds the image application service from explicit Effect dependencies.
 *
 * @param {PlatformConfig} config - Resolved application configuration.
 * @param {InputRepositoryShape} repository - Upload registry port.
 * @param {InputStorageShape} storage - Local input storage port.
 * @param {RateLimiterShape} rateLimiter - Bounded local rate limiter.
 * @returns {ImageServiceShape} Application service implementation.
 */
const createImageService = (
  config: PlatformConfig,
  repository: InputRepositoryShape,
  storage: InputStorageShape,
  rateLimiter: RateLimiterShape,
): ImageServiceShape => ({
  upload: (
    bytes: Uint8Array,
    clientKey: string,
  ): Effect.Effect<InputImageResponse, ImageServiceError> =>
    uploadImage(config, repository, storage, rateLimiter, bytes, clientKey),
});

/** Public upload use case shared by every HTTP adapter. */
class ImageService extends Effect.Service<ImageService>()(
  ServiceTag.imageService,
  {
    effect: Effect.all([
      ConfigService,
      InputRepository,
      InputStorage,
      RateLimiter,
    ]).pipe(
      Effect.map(
        ([config, repository, storage, rateLimiter]: readonly [
          PlatformConfig,
          InputRepositoryShape,
          InputStorageShape,
          RateLimiterShape,
        ]): ImageServiceShape =>
          createImageService(config, repository, storage, rateLimiter),
      ),
    ),
  },
) {}

export {
  createImageService,
  ImageService,
  persistUpload,
  toInputImageResponse,
  uploadImage,
  validateUpload,
};
