import { describe, expect, test } from "bun:test";
import { SchemaParseOption } from "@app/core/runtime/runtime.constants";
import { JobMode } from "@app/modules/jobs/job.constants";
import { JobCreateRequestSchema } from "@app/modules/jobs/job.schema";
import type { JobCreateRequest } from "@app/modules/jobs/job.types";
import { jobMode } from "@app/modules/jobs/job.utils";
import { JobRequestFixture } from "@test/fixtures/platform.fixture";
import { Effect, Either, Schema } from "effect";

/** Decoder options the transport boundary applies to every request body. */
const StrictParseOptions = {
  onExcessProperty: SchemaParseOption.rejectExcessProperty,
} as const;

/**
 * Decodes one request body exactly as the transport boundary would.
 *
 * @param {unknown} body - Candidate request body.
 * @returns {Promise<Either.Either<JobCreateRequest, unknown>>} Decoded outcome.
 */
const decode = (
  body: unknown,
): Promise<Either.Either<JobCreateRequest, unknown>> =>
  Effect.runPromise(
    Effect.either(
      Schema.decodeUnknown(JobCreateRequestSchema, StrictParseOptions)(body),
    ),
  );

describe("generation request decoding", (): void => {
  // The queue holds bodies written against the previous contract, and the
  // repository decodes them with this very schema on every read.
  test("accepts a body written before modes existed", async (): Promise<void> => {
    const outcome: Either.Either<JobCreateRequest, unknown> =
      await decode(JobRequestFixture);
    expect(Either.isRight(outcome)).toBe(true);
    if (Either.isRight(outcome)) {
      expect(jobMode(outcome.right)).toBe(JobMode.textToImage);
    }
  });

  test("requires an input image for image-to-image", async (): Promise<void> => {
    const outcome: Either.Either<JobCreateRequest, unknown> = await decode({
      ...JobRequestFixture,
      mode: JobMode.imageToImage,
    });
    expect(Either.isLeft(outcome)).toBe(true);
  });

  test("requires a mask for inpainting", async (): Promise<void> => {
    const outcome: Either.Either<JobCreateRequest, unknown> = await decode({
      ...JobRequestFixture,
      image: { imageId: "img_1" },
      mode: JobMode.inpaint,
    });
    expect(Either.isLeft(outcome)).toBe(true);
  });

  test("accepts every modifier alongside an image-to-image request", async (): Promise<void> => {
    const outcome: Either.Either<JobCreateRequest, unknown> = await decode({
      ...JobRequestFixture,
      clipSkip: 2,
      controlNet: { image: { imageId: "img_2" }, strength: 0.9 },
      guidance: { distilled: 3.5, image: 1.5 },
      hires: { denoisingStrength: 0.4, scale: 2, steps: 15 },
      image: { imageId: "img_1" },
      ipAdapter: { image: { imageId: "img_3" }, strength: 0.7 },
      loras: [{ name: "detail-tweaker", weight: 0.8 }],
      mode: JobMode.imageToImage,
      referenceImages: [{ imageId: "img_4" }],
      sampler: "euler_a",
      scheduler: "karras",
      strength: 0.65,
    });
    expect(Either.isRight(outcome)).toBe(true);
  });

  test("rejects a strength outside the zero-to-one range", async (): Promise<void> => {
    const outcome: Either.Either<JobCreateRequest, unknown> = await decode({
      ...JobRequestFixture,
      image: { imageId: "img_1" },
      mode: JobMode.imageToImage,
      strength: 2,
    });
    expect(Either.isLeft(outcome)).toBe(true);
  });

  test("rejects a mode the platform does not implement", async (): Promise<void> => {
    const outcome: Either.Either<JobCreateRequest, unknown> = await decode({
      ...JobRequestFixture,
      mode: "video-generation",
    });
    expect(Either.isLeft(outcome)).toBe(true);
  });

  // Silently dropping it would sample the prompt alone and hand back an image
  // the caller has no reason to think was generated without their input.
  test("rejects an input image supplied without the matching mode", async (): Promise<void> => {
    const outcome: Either.Either<JobCreateRequest, unknown> = await decode({
      ...JobRequestFixture,
      image: { imageId: "img_1" },
    });
    expect(Either.isLeft(outcome)).toBe(true);
  });
});
