import type { PlatformConfig } from "@app/core/config/config.types";
import type { DatabaseError } from "@app/core/errors/error.types";
import {
  InvalidRequestError,
  LimitExceededError,
} from "@app/core/errors/error.types";
import type { InputRepositoryShape } from "@app/modules/images/image.interface";
import type { InputImage } from "@app/modules/images/image.types";
import {
  JobLimitName,
  JobMessage,
  JobMode,
} from "@app/modules/jobs/job.constants";
import type {
  JobControlNetSelection,
  JobCreateRequest,
} from "@app/modules/jobs/job.types";
import { referencedImageIds } from "@app/modules/jobs/job.utils";
import { Effect, Option, Predicate } from "effect";

/** Uploads a request references, keyed by the identifier that named them. */
type ResolvedImages = ReadonlyMap<string, InputImage>;

/** A referenced image failed lookup or its input limits. */
type ImageValidationError =
  | DatabaseError
  | InvalidRequestError
  | LimitExceededError;

/** Combined sizes of the named guides sent to the engine. */
interface GuideSize {
  readonly bytes: number;
  readonly pixels: number;
}

/** Starting total for the guide budget. */
const EmptyGuideSize: GuideSize = { bytes: 0, pixels: 0 } as const;

/**
 * Bounds encoded and decoded guide data, including repeated references.
 *
 * @param {JobCreateRequest} request - Schema-valid request.
 * @param {ResolvedImages} images - Registry rows for the requested guides.
 * @param {PlatformConfig["limits"]} limits - Image byte and pixel limits.
 * @return {Effect.Effect<void, LimitExceededError>} Aggregate limit check.
 */
const validateGuideSize = (
  request: JobCreateRequest,
  images: ResolvedImages,
  limits: PlatformConfig["limits"],
): Effect.Effect<void, LimitExceededError> => {
  const size: GuideSize = (request.controlNets ?? []).reduce(
    (total: GuideSize, guide: JobControlNetSelection): GuideSize => {
      const image: Option.Option<InputImage> = Option.fromNullable(
        images.get(guide.image.imageId),
      );
      if (Option.isNone(image)) return total;
      return {
        bytes: total.bytes + image.value.sizeBytes,
        pixels: total.pixels + image.value.width * image.value.height,
      };
    },
    EmptyGuideSize,
  );
  if (size.bytes > limits.maxImageBytes) {
    return Effect.fail(
      new LimitExceededError({
        limit: JobLimitName.imageBytes,
        message: JobMessage.controlNetsImageBytesExceeded,
      }),
    );
  }
  const pixelBudget: number =
    limits.maxControlNetPixels ?? limits.maxInputPixels;
  return size.pixels > pixelBudget
    ? Effect.fail(
        new LimitExceededError({
          limit: Predicate.isUndefined(limits.maxControlNetPixels)
            ? JobLimitName.inputPixels
            : JobLimitName.controlNetPixels,
          message: JobMessage.controlNetsPixelsExceeded,
        }),
      )
    : Effect.void;
};

/**
 * Resolves one referenced upload, or reports that it is not there any more.
 *
 * @param {InputRepositoryShape} repository - Upload registry.
 * @param {string} id - Referenced upload identifier.
 * @returns {Effect.Effect<InputImage, DatabaseError | InvalidRequestError>} Upload.
 */
const requireImage = (
  repository: InputRepositoryShape,
  id: string,
): Effect.Effect<InputImage, DatabaseError | InvalidRequestError> =>
  repository.getById(id).pipe(
    Effect.flatMap(
      (
        image: Option.Option<InputImage>,
      ): Effect.Effect<InputImage, InvalidRequestError> =>
        Option.match(image, {
          onNone: (): Effect.Effect<InputImage, InvalidRequestError> =>
            Effect.fail(
              new InvalidRequestError({
                message: `${JobMessage.unknownImage}: ${id}`,
              }),
            ),
          onSome: (
            present: InputImage,
          ): Effect.Effect<InputImage, InvalidRequestError> =>
            Effect.succeed(present),
        }),
    ),
  );

/**
 * Validates that an inpainting mask covers exactly its input image.
 *
 * A mask of a different size is silently stretched or cropped by the engine,
 * which repaints a region the caller did not choose. Rejecting it is the only
 * way that mistake surfaces.
 *
 * @param {JobCreateRequest} request - Schema-valid request.
 * @param {ResolvedImages} images - Resolved uploads of the request.
 * @returns {Effect.Effect<void, InvalidRequestError>} Mask validation effect.
 */
const validateMaskDimensions = (
  request: JobCreateRequest,
  images: ResolvedImages,
): Effect.Effect<void, InvalidRequestError> => {
  if (request.mode !== JobMode.inpaint) return Effect.void;
  const image: InputImage | undefined = images.get(request.image.imageId);
  const mask: InputImage | undefined = images.get(request.mask.imageId);
  const matches: boolean =
    image?.width === mask?.width && image?.height === mask?.height;
  return matches
    ? Effect.void
    : Effect.fail(
        new InvalidRequestError({ message: JobMessage.maskSizeMismatch }),
      );
};

/**
 * Resolves and validates every upload a request references.
 *
 * @param {InputRepositoryShape} repository - Upload registry.
 * @param {JobCreateRequest} request - Schema-valid request.
 * @param {PlatformConfig["limits"]} limits - Existing limits for image data.
 * @return {Effect.Effect<ResolvedImages, ImageValidationError>} Uploads.
 */
const validateImages = (
  repository: InputRepositoryShape,
  request: JobCreateRequest,
  limits: PlatformConfig["limits"],
): Effect.Effect<ResolvedImages, ImageValidationError> =>
  Effect.forEach(
    referencedImageIds(request),
    (
      id: string,
    ): Effect.Effect<
      readonly [string, InputImage],
      DatabaseError | InvalidRequestError
    > =>
      requireImage(repository, id).pipe(
        Effect.map((image: InputImage): readonly [string, InputImage] => [
          id,
          image,
        ]),
      ),
  ).pipe(
    Effect.map(
      (entries: readonly (readonly [string, InputImage])[]): ResolvedImages =>
        new Map(entries),
    ),
    Effect.tap(
      (images: ResolvedImages): Effect.Effect<void, InvalidRequestError> =>
        validateMaskDimensions(request, images),
    ),
    Effect.tap(
      (images: ResolvedImages): Effect.Effect<void, LimitExceededError> =>
        validateGuideSize(request, images, limits),
    ),
  );

export type { ResolvedImages };
export { requireImage, validateImages, validateMaskDimensions };
