import { ConfigService } from "@app/core/config/config.service";
import type {
  EngineConfig,
  PlatformConfig,
} from "@app/core/config/config.types";
import type {
  EngineUnavailableError,
  InvalidRequestError,
  LimitExceededError,
  RateLimitedError,
} from "@app/core/errors/error.types";
import { ServiceTag } from "@app/core/runtime/service.constants";
import { RateLimiter } from "@app/core/security/rate-limit.service";
import type { RateLimiterShape } from "@app/core/security/security.interface";
import {
  imageGuidesUnavailable,
  requestEngineImageGuides,
} from "@app/infrastructure/engine/engine-guides.service";
import type { ProbedImage } from "@app/infrastructure/storage/image-probe.helpers";
import { validateUpload } from "@app/modules/images/image.service";
import type {
  GuideModeValue,
  ImageGuides,
} from "@app/modules/images/image-guide.schema";
import {
  AllGuidesJsonSchema,
  GuideMode,
  PoseGuideJsonSchema,
} from "@app/modules/images/image-guide.schema";
import { OutputMimeType } from "@app/modules/jobs/job.constants";
import { HttpClient } from "@effect/platform";
import { Effect, Predicate, Schema } from "effect";

/** Guide target and JSON body allowance for three guides. */
const GuideRequest = {
  encodedByteFactor: 4,
  envelopeBytes: 1024,
  primaryEngineIndex: 0,
} as const;

/** Dependencies of the image guide use case. */
interface ImageGuideDependencies {
  readonly client: HttpClient.HttpClient;
  readonly config: PlatformConfig;
  readonly rateLimiter: RateLimiterShape;
}

/** Errors reported while validating and annotating an input photo. */
type ImageGuideError =
  | EngineUnavailableError
  | InvalidRequestError
  | LimitExceededError
  | RateLimitedError;

/** Use-case interface consumed by the image controller. */
interface ImageGuideServiceShape {
  /**
   * Requests guides for a validated caller.
   * @param {Uint8Array} bytes - Raw image.
   * @param {GuideModeValue} mode - Guide selection.
   * @param {string} clientKey - Caller rate-limit key.
   * @return {Effect.Effect<ImageGuides, ImageGuideError>} Guide result.
   */
  readonly annotate: (
    bytes: Uint8Array,
    mode: GuideModeValue,
    clientKey: string,
  ) => Effect.Effect<ImageGuides, ImageGuideError>;
}

/**
 * Sends raw image bytes to the primary generation engine for guide extraction.
 *
 * @param {ImageGuideDependencies} dependencies - Configured HTTP transport.
 * @param {Uint8Array} bytes - Validated image bytes.
 * @param {ProbedImage} image - File format read from those bytes.
 * @param {GuideModeValue} mode - Explicit guide selection.
 * @return {Effect.Effect<ImageGuides, EngineUnavailableError>} Guide response.
 */
const requestImageGuides = (
  dependencies: ImageGuideDependencies,
  bytes: Uint8Array,
  image: ProbedImage,
  mode: GuideModeValue,
): Effect.Effect<ImageGuides, EngineUnavailableError> => {
  const config: PlatformConfig = dependencies.config;
  const engine: EngineConfig | undefined =
    config.engines[GuideRequest.primaryEngineIndex];
  if (Predicate.isUndefined(engine) || !config.security.apiKey) {
    return Effect.fail(imageGuidesUnavailable());
  }
  return requestEngineImageGuides(dependencies.client, engine, {
    apiKey: config.security.apiKey,
    bytes,
    contentType: OutputMimeType[image.format],
    maxBytes:
      config.limits.maxImageBytes * GuideRequest.encodedByteFactor +
      GuideRequest.envelopeBytes,
    mode,
  }).pipe(
    Effect.flatMap(
      mode === GuideMode.all
        ? Schema.decodeUnknown(AllGuidesJsonSchema)
        : Schema.decodeUnknown(PoseGuideJsonSchema),
    ),
    Effect.mapError(imageGuidesUnavailable),
  );
};

/**
 * Rate-limits and validates a photo before forwarding it for annotation.
 *
 * @param {ImageGuideDependencies} dependencies - Explicit application ports.
 * @param {Uint8Array} bytes - Raw uploaded image.
 * @param {GuideModeValue} mode - Explicit guide selection.
 * @param {string} clientKey - Caller rate-limit key.
 * @return {Effect.Effect<ImageGuides, ImageGuideError>} Validated guide images.
 */
const annotateImage = (
  dependencies: ImageGuideDependencies,
  bytes: Uint8Array,
  mode: GuideModeValue,
  clientKey: string,
): Effect.Effect<ImageGuides, ImageGuideError> =>
  dependencies.rateLimiter.consume(clientKey).pipe(
    Effect.zipRight(validateUpload(dependencies.config, bytes)),
    Effect.flatMap(
      (
        image: ProbedImage,
      ): Effect.Effect<ImageGuides, EngineUnavailableError> =>
        requestImageGuides(dependencies, bytes, image, mode),
    ),
  );

/** Private image annotation use case over the configured platform runtime. */
class ImageGuideService extends Effect.Service<ImageGuideService>()(
  ServiceTag.imageGuideService,
  {
    effect: Effect.all({
      client: HttpClient.HttpClient,
      config: ConfigService,
      rateLimiter: RateLimiter,
    }).pipe(
      Effect.map(
        (dependencies: ImageGuideDependencies): ImageGuideServiceShape => ({
          /**
           * Requests guides using the configured generation engine.
           * @param {Uint8Array} bytes - Raw image.
           * @param {GuideModeValue} mode - Guide selection.
           * @param {string} clientKey - Caller rate-limit key.
           * @return {Effect.Effect<ImageGuides, ImageGuideError>} Guide result.
           */
          annotate: (
            bytes: Uint8Array,
            mode: GuideModeValue,
            clientKey: string,
          ): Effect.Effect<ImageGuides, ImageGuideError> =>
            annotateImage(dependencies, bytes, mode, clientKey),
        }),
      ),
    ),
  },
) {}

export type { ImageGuideError };
export { ImageGuideService };
