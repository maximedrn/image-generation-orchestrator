import { afterEach, describe, expect, test } from "bun:test";
import { ModelFeature } from "@app/core/config/config.constants";
import type { PlatformConfig } from "@app/core/config/config.types";
import { ErrorTag } from "@app/core/errors/error.constants";
import type { DatabaseServiceShape } from "@app/infrastructure/database/database.types";
import { validateCatalogSelections } from "@app/modules/jobs/admission/job-selection.helpers";
import { JobMessage, JobMode } from "@app/modules/jobs/job.constants";
import type { JobServiceError } from "@app/modules/jobs/job.interface";
import type {
  InpaintRequest,
  JobCreateRequest,
  JobResponse,
} from "@app/modules/jobs/job.types";
import type { ModelServiceShape } from "@app/modules/models/model.interface";
import {
  createModelViewFixture,
  createStubModelService,
} from "@test/fixtures/engine.fixture";
import {
  createJobServiceFixture,
  type JobServiceFixture,
} from "@test/fixtures/job-service.fixture";
import {
  createInputImageFixture,
  createPlatformConfigFixture,
  JobRequestFixture,
  TestIdentifier,
} from "@test/fixtures/platform.fixture";
import {
  TestCaller,
  TestControlStrength,
  TestTempRoot,
} from "@test/fixtures/test.constants";
import { Effect, Either } from "effect";

/** Databases opened by the running test. */
const OpenDatabases: DatabaseServiceShape[] = [];

/** Configuration every scenario in this suite starts from. */
const CapabilityConfig: PlatformConfig = createPlatformConfigFixture(
  `${TestTempRoot}/job-capabilities`,
);

/** Named guide that must be validated against a discovered model catalog. */
const DepthGuide = {
  image: { imageId: TestIdentifier.image },
  model: "depth",
  strength: 0.4,
} as const;

/**
 * Submits one request through a service shaped by the scenario.
 *
 * @param {JobCreateRequest} request - Schema-valid request.
 * @param {ModelServiceShape} models - Catalog the admission validates against.
 * @param {PlatformConfig} config - Runtime guardrails.
 * @returns {Promise<Either.Either<JobResponse, JobServiceError>>} Outcome.
 */
const submit = (
  request: JobCreateRequest,
  models: ModelServiceShape = createStubModelService(),
  config: PlatformConfig = CapabilityConfig,
): Promise<Either.Either<JobResponse, JobServiceError>> =>
  Effect.runPromise(
    Effect.gen(function* submitEffect() {
      const fixture: JobServiceFixture = yield* createJobServiceFixture(
        config,
        {
          images: [
            createInputImageFixture(TestIdentifier.image),
            createInputImageFixture(TestIdentifier.mask),
          ],
          models,
        },
      );
      OpenDatabases.push(fixture.database);
      return yield* Effect.either(
        fixture.service.submit(request, TestCaller.rateLimitKey),
      );
    }),
  );

/**
 * Reads the error tag of a rejected admission.
 *
 * @param {Either.Either<JobResponse, JobServiceError>} outcome - Admission outcome.
 * @returns {string} Tag of the failure, or an empty string when it succeeded.
 */
const failureTag = (
  outcome: Either.Either<JobResponse, JobServiceError>,
): string => (Either.isLeft(outcome) ? outcome.left._tag : "");

afterEach((): void => {
  for (const database of OpenDatabases.splice(0)) database.client.close();
});

describe("declared capability admission", (): void => {
  test("accepts a mode the model declares", async (): Promise<void> => {
    const outcome: Either.Either<JobResponse, JobServiceError> = await submit({
      ...JobRequestFixture,
      image: { imageId: TestIdentifier.image },
      mode: JobMode.imageToImage,
    });
    expect(Either.isRight(outcome)).toBe(true);
  });

  test("rejects a mode the model does not declare", async (): Promise<void> => {
    const narrowed: PlatformConfig = {
      ...CapabilityConfig,
      models: {
        [TestIdentifier.model]: {
          features: [],
          maxHeight: 2048,
          maxWidth: 2048,
        },
      },
    };
    const outcome: Either.Either<JobResponse, JobServiceError> = await submit(
      {
        ...JobRequestFixture,
        image: { imageId: TestIdentifier.image },
        mode: JobMode.imageToImage,
      },
      createStubModelService(),
      narrowed,
    );
    expect(failureTag(outcome)).toBe(ErrorTag.invalidRequest);
  });

  test("rejects a modifier the model does not declare", async (): Promise<void> => {
    const narrowed: PlatformConfig = {
      ...CapabilityConfig,
      models: {
        [TestIdentifier.model]: {
          features: [ModelFeature.imageToImage],
          maxHeight: 2048,
          maxWidth: 2048,
        },
      },
    };
    const outcome: Either.Either<JobResponse, JobServiceError> = await submit(
      {
        ...JobRequestFixture,
        controlNets: [
          {
            image: { imageId: TestIdentifier.image },
            model: TestIdentifier.controlNet,
            strength: TestControlStrength.standard,
          },
        ],
        image: { imageId: TestIdentifier.image },
        mask: { imageId: TestIdentifier.mask },
        mode: JobMode.inpaint,
      },
      createStubModelService(),
      narrowed,
    );
    expect(failureTag(outcome)).toBe(ErrorTag.invalidRequest);
  });

  test("rejects an image the platform never stored", async (): Promise<void> => {
    const outcome: Either.Either<JobResponse, JobServiceError> = await submit({
      ...JobRequestFixture,
      image: { imageId: "img_never-uploaded" },
      mode: JobMode.imageToImage,
    });
    expect(failureTag(outcome)).toBe(ErrorTag.invalidRequest);
  });

  test("rejects an inpainting mask of a different size", async (): Promise<void> => {
    const config: PlatformConfig = CapabilityConfig;
    const outcome: Either.Either<JobResponse, JobServiceError> =
      await Effect.runPromise(
        Effect.gen(function* mismatchEffect() {
          const fixture: JobServiceFixture = yield* createJobServiceFixture(
            config,
            {
              images: [
                createInputImageFixture(TestIdentifier.image),
                {
                  ...createInputImageFixture(TestIdentifier.mask),
                  height: 256,
                },
              ],
            },
          );
          OpenDatabases.push(fixture.database);
          return yield* Effect.either(
            fixture.service.submit(
              {
                ...JobRequestFixture,
                image: { imageId: TestIdentifier.image },
                mask: { imageId: TestIdentifier.mask },
                mode: JobMode.inpaint,
              },
              TestCaller.rateLimitKey,
            ),
          );
        }),
      );
    expect(failureTag(outcome)).toBe(ErrorTag.invalidRequest);
  });

  test("links every referenced image to the admitted job", async (): Promise<void> => {
    const linked: readonly string[] = await Effect.runPromise(
      Effect.gen(function* linkEffect() {
        const fixture: JobServiceFixture = yield* createJobServiceFixture(
          CapabilityConfig,
          { images: [createInputImageFixture(TestIdentifier.image)] },
        );
        OpenDatabases.push(fixture.database);
        const response: JobResponse = yield* fixture.service.submit(
          {
            ...JobRequestFixture,
            image: { imageId: TestIdentifier.image },
            mode: JobMode.imageToImage,
          },
          TestCaller.rateLimitKey,
        );
        return fixture.registry.links.get(response.id) ?? [];
      }),
    );
    expect(linked).toEqual([TestIdentifier.image]);
  });
});

describe("catalog selection admission", (): void => {
  test("requires a model catalog entry for named ControlNet guides", async (): Promise<void> => {
    const request: InpaintRequest = {
      ...JobRequestFixture,
      controlNets: [DepthGuide],
      image: { imageId: TestIdentifier.image },
      mask: { imageId: TestIdentifier.mask },
      mode: JobMode.inpaint,
    };
    await expect(
      Effect.runPromise(validateCatalogSelections(request, [])),
    ).rejects.toThrow(JobMessage.capabilitiesUnknown);
    await expect(
      Effect.runPromise(validateCatalogSelections(JobRequestFixture, [])),
    ).resolves.toBeUndefined();
  });

  test("accepts a lora the model publishes", async (): Promise<void> => {
    const outcome: Either.Either<JobResponse, JobServiceError> = await submit(
      {
        ...JobRequestFixture,
        loras: [{ name: TestIdentifier.lora, weight: 1 }],
      },
      createStubModelService([
        createModelViewFixture({ loras: [{ name: TestIdentifier.lora }] }),
      ]),
    );
    expect(Either.isRight(outcome)).toBe(true);
  });

  test("rejects a lora the model does not publish", async (): Promise<void> => {
    const outcome: Either.Either<JobResponse, JobServiceError> = await submit(
      { ...JobRequestFixture, loras: [{ name: "not-installed", weight: 1 }] },
      createStubModelService([
        createModelViewFixture({ loras: [{ name: TestIdentifier.lora }] }),
      ]),
    );
    expect(failureTag(outcome)).toBe(ErrorTag.invalidRequest);
  });

  // Engines start after the platform reports healthy, so a cold catalog is a
  // normal state. Answering 503 keeps the verdict retryable instead of turning
  // a valid selection into a permanent rejection.
  test("defers a selection while no engine has published its capabilities", async (): Promise<void> => {
    const outcome: Either.Either<JobResponse, JobServiceError> = await submit(
      { ...JobRequestFixture, sampler: "euler_a" },
      createStubModelService([createModelViewFixture({ available: false })]),
    );
    expect(failureTag(outcome)).toBe(ErrorTag.engineUnavailable);
  });

  test("admits a request naming nothing selectable while the catalog is cold", async (): Promise<void> => {
    const outcome: Either.Either<JobResponse, JobServiceError> = await submit(
      JobRequestFixture,
      createStubModelService([createModelViewFixture({ available: false })]),
    );
    expect(Either.isRight(outcome)).toBe(true);
  });
});
