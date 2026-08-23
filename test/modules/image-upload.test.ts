import { describe, expect, test } from "bun:test";
import type { PlatformConfig } from "@app/core/config/config.types";
import { ErrorTag } from "@app/core/errors/error.constants";
import { createRateLimiter } from "@app/core/security/rate-limit.service";
import type { RateLimiterShape } from "@app/core/security/security.interface";
import type { InputStorageShape } from "@app/infrastructure/storage/input-storage.interface";
import { ImageIdPrefix } from "@app/modules/images/image.constants";
import type {
  ImageServiceError,
  ImageServiceShape,
  InputRepositoryShape,
} from "@app/modules/images/image.interface";
import { createImageService } from "@app/modules/images/image.service";
import type { InputImageResponse } from "@app/modules/images/image.types";
import { JobLimitName, OutputMimeType } from "@app/modules/jobs/job.constants";
import {
  createMemoryInputRepository,
  createMemoryInputStorage,
  type MemoryInputRegistry,
} from "@test/fixtures/input.fixture";
import { createPlatformConfigFixture } from "@test/fixtures/platform.fixture";
import { TestCaller, TestTempRoot } from "@test/fixtures/test.constants";
import { Effect, Either } from "effect";

/** Configuration every scenario in this suite starts from. */
const UploadConfig: PlatformConfig = createPlatformConfigFixture(
  `${TestTempRoot}/image-upload`,
);

/**
 * Builds the smallest PNG the probe accepts.
 *
 * @param {number} width - Width to encode.
 * @param {number} height - Height to encode.
 * @returns {Uint8Array} Header-only PNG payload.
 */
const createPng = (width: number, height: number): Uint8Array => {
  const bytes: Uint8Array = new Uint8Array(24);
  bytes.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], 0);
  const view: DataView = new DataView(bytes.buffer);
  view.setUint32(16, width);
  view.setUint32(20, height);
  return bytes;
};

/** One upload service and the registry standing behind it. */
interface UploadFixture {
  readonly registry: MemoryInputRegistry;
  readonly service: ImageServiceShape;
}

/**
 * Builds one upload service over in-memory storage and registry.
 *
 * @param {PlatformConfig} config - Runtime guardrails.
 * @returns {Effect.Effect<UploadFixture>} Service and the state behind it.
 */
const createUploadFixture = (
  config: PlatformConfig = UploadConfig,
): Effect.Effect<UploadFixture> =>
  Effect.gen(function* createUploadFixtureEffect() {
    const registry: MemoryInputRegistry = createMemoryInputRepository();
    const storage: InputStorageShape = createMemoryInputStorage();
    const rateLimiter: RateLimiterShape = yield* createRateLimiter(
      config.rateLimit,
    );
    const repository: InputRepositoryShape = registry.repository;
    return {
      registry,
      service: createImageService(config, repository, storage, rateLimiter),
    };
  });

/**
 * Uploads one payload and materializes the typed failure channel.
 *
 * @param {Uint8Array} bytes - Payload to upload.
 * @param {PlatformConfig} config - Runtime guardrails.
 * @returns {Promise<Either.Either<InputImageResponse, ImageServiceError>>} Outcome.
 */
const upload = (
  bytes: Uint8Array,
  config: PlatformConfig = UploadConfig,
): Promise<Either.Either<InputImageResponse, ImageServiceError>> =>
  Effect.runPromise(
    createUploadFixture(config).pipe(
      Effect.flatMap(
        (
          fixture: UploadFixture,
        ): Effect.Effect<
          Either.Either<InputImageResponse, ImageServiceError>
        > =>
          Effect.either(fixture.service.upload(bytes, TestCaller.rateLimitKey)),
      ),
    ),
  );

describe("image upload admission", (): void => {
  test("stores a readable image and describes what it stored", async (): Promise<void> => {
    const outcome: Either.Either<InputImageResponse, ImageServiceError> =
      await upload(createPng(1024, 512));
    expect(Either.isRight(outcome)).toBe(true);
    if (Either.isRight(outcome)) {
      expect(outcome.right.id.startsWith(ImageIdPrefix)).toBe(true);
      expect(outcome.right.height).toBe(512);
      expect(outcome.right.width).toBe(1024);
      // The container comes from the payload, never from the declared type.
      expect(outcome.right.mimeType).toBe(OutputMimeType.png);
      expect("path" in outcome.right).toBe(false);
    }
  });

  test("registers the upload so a job can reference it", async (): Promise<void> => {
    const stored: number = await Effect.runPromise(
      Effect.gen(function* registeredEffect() {
        const fixture: UploadFixture = yield* createUploadFixture();
        yield* fixture.service.upload(
          createPng(64, 64),
          TestCaller.rateLimitKey,
        );
        return fixture.registry.images.size;
      }),
    );
    expect(stored).toBe(1);
  });

  test("rejects an empty payload", async (): Promise<void> => {
    const outcome: Either.Either<InputImageResponse, ImageServiceError> =
      await upload(new Uint8Array(0));
    expect(Either.isLeft(outcome)).toBe(true);
    if (Either.isLeft(outcome)) {
      expect(outcome.left._tag).toBe(ErrorTag.invalidRequest);
    }
  });

  test("rejects a payload that is not a readable image", async (): Promise<void> => {
    const outcome: Either.Either<InputImageResponse, ImageServiceError> =
      await upload(
        new TextEncoder().encode("not an image, whatever it claims"),
      );
    expect(Either.isLeft(outcome)).toBe(true);
    if (Either.isLeft(outcome)) {
      expect(outcome.left._tag).toBe(ErrorTag.invalidRequest);
    }
  });

  test("rejects an image past the configured pixel budget", async (): Promise<void> => {
    const bounded: PlatformConfig = {
      ...UploadConfig,
      limits: { ...UploadConfig.limits, maxInputPixels: 1024 },
    };
    const outcome: Either.Either<InputImageResponse, ImageServiceError> =
      await upload(createPng(1024, 512), bounded);
    expect(Either.isLeft(outcome)).toBe(true);
    if (Either.isLeft(outcome)) {
      expect(outcome.left._tag).toBe(ErrorTag.limitExceeded);
      expect("limit" in outcome.left ? outcome.left.limit : "").toBe(
        JobLimitName.inputPixels,
      );
    }
  });

  test("rejects a payload past the configured byte budget", async (): Promise<void> => {
    const bounded: PlatformConfig = {
      ...UploadConfig,
      limits: { ...UploadConfig.limits, maxImageBytes: 8 },
    };
    const outcome: Either.Either<InputImageResponse, ImageServiceError> =
      await upload(createPng(64, 64), bounded);
    expect(Either.isLeft(outcome)).toBe(true);
    if (Either.isLeft(outcome)) {
      expect("limit" in outcome.left ? outcome.left.limit : "").toBe(
        JobLimitName.imageBytes,
      );
    }
  });
});
