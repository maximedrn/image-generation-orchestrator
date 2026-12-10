import { afterEach, describe, expect, test } from "bun:test";
import { ModelFeature } from "@app/core/config/config.constants";
import type {
  EngineConfig,
  PlatformConfig,
} from "@app/core/config/config.types";
import { EngineFeature } from "@app/infrastructure/engine/engine.constants";
import type { EngineGatewayError } from "@app/infrastructure/engine/engine.interface";
import type {
  EngineCapabilities,
  EngineGenerationRequest,
  EngineSubmission,
} from "@app/infrastructure/engine/engine.types";
import {
  StableDiffusionEndpoint,
  StableDiffusionFeature,
  StableDiffusionHttp,
  StableDiffusionJobKind,
  StableDiffusionJobStatus,
  StableDiffusionMessage,
} from "@app/infrastructure/engine/stable-diffusion/stable-diffusion.constants";
import { submitStableDiffusionJob } from "@app/infrastructure/engine/stable-diffusion/stable-diffusion.service";
import { toEngineCapabilities } from "@app/infrastructure/engine/stable-diffusion/stable-diffusion.utils";
import { JobMessage, JobMode } from "@app/modules/jobs/job.constants";
import { JobCreateRequestSchema } from "@app/modules/jobs/job.schema";
import type {
  InpaintRequest,
  JobControlNetSelection,
  JobControlNets,
  JobCreateRequest,
} from "@app/modules/jobs/job.types";
import { referencedImageIds } from "@app/modules/jobs/job.utils";
import { requiredFeatures } from "@app/modules/jobs/job-capability.helpers";
import { validateImages } from "@app/modules/jobs/job-image.helpers";
import { validateSelections } from "@app/modules/jobs/job-selection.helpers";
import { FetchHttpClient, HttpClient } from "@effect/platform";
import {
  createGenerationFixture,
  createModelViewFixture,
} from "@test/fixtures/engine.fixture";
import {
  createMemoryInputRepository,
  type MemoryInputRegistry,
} from "@test/fixtures/input.fixture";
import {
  createInputImageFixture,
  createPlatformConfigFixture,
  getFirstEngineFixture,
  JobRequestFixture,
} from "@test/fixtures/platform.fixture";
import { TestRemoteJobId, TestTempRoot } from "@test/fixtures/test.constants";
import { Effect, Predicate, Schema } from "effect";

/**
 * Decodes the public admission payload and the persisted request shape.
 * @param {unknown} input - Proposed job body.
 * @return {JobCreateRequest} Valid public generation request.
 */
const decode: (input: unknown) => JobCreateRequest = Schema.decodeUnknownSync(
  JobCreateRequestSchema,
);

/** Input guides, including one model used again with a different image. */
const Guide = {
  clothing: { image: { imageId: "clothing" }, model: "depth", strength: 0 },
  depth: { image: { imageId: "depth" }, model: "depth", strength: 0.3 },
  edge: { image: { imageId: "edge" }, model: "softedge", strength: 0.4 },
  pose: { image: { imageId: "pose" }, model: "openpose", strength: 0.6 },
} as const;

/** Caller order deliberately differs from the engine catalog order. */
const Guides: JobControlNets = [
  { ...Guide.depth, promptPriority: true },
  { ...Guide.pose, promptPriority: false },
  Guide.edge,
  Guide.clothing,
];

/** Trusted model IDs the fixture engine has registered. */
const Registered = ["softedge", "depth", "openpose"] as const;

/** Existing inpaint workflow using reduced denoising. */
const BaseRequest: InpaintRequest = {
  ...JobRequestFixture,
  image: { imageId: "source" },
  mask: { imageId: "mask" },
  mode: JobMode.inpaint,
  strength: 0.55,
} as const;

/** One request applying every guide. */
const MultiRequest: InpaintRequest = { ...BaseRequest, controlNets: Guides };

/** Input assets resolved by the dispatcher. */
const Images: Readonly<Record<string, string>> = {
  clothing: "clothing-payload",
  depth: "depth-payload",
  edge: "edge-payload",
  mask: "mask-payload",
  pose: "pose-payload",
  source: "init-payload",
} as const;

/** Complete native accepted response. */
const Acknowledgement = {
  created: 1,
  id: TestRemoteJobId.adapter,
  kind: StableDiffusionJobKind.imageGeneration,
  poll_url: `${StableDiffusionEndpoint.jobs}/${TestRemoteJobId.adapter}`,
  status: StableDiffusionJobStatus.queued,
} as const;

/** Request positions and invalid input used in the checks. */
const TestValue = {
  invalidStrength: 2,
  legacySubmission: 1,
  multiSubmission: 0,
  port: 0,
  restrictedBytes: 8,
  restrictedPixels: 262_144,
  submissions: 2,
} as const;

/** Local test servers closed after their last assertion. */
const servers: Bun.Server<undefined>[] = [];

/**
 * Submits a resolved request to a stub server using the production adapter.
 * @param {EngineConfig} engine - HTTP endpoint and engine options.
 * @param {EngineGenerationRequest} request - Resolved generation inputs.
 * @return {Promise<EngineSubmission>} Accepted native job identifier.
 */
const submit = (
  engine: EngineConfig,
  request: EngineGenerationRequest,
): Promise<EngineSubmission> =>
  Effect.runPromise(
    HttpClient.HttpClient.pipe(
      Effect.flatMap(
        (
          client: HttpClient.HttpClient,
        ): Effect.Effect<EngineSubmission, EngineGatewayError> =>
          submitStableDiffusionJob(client, engine, request),
      ),
      Effect.provide(FetchHttpClient.layer),
    ),
  );

afterEach(async (): Promise<void> => {
  await Promise.all(
    servers
      .splice(TestValue.multiSubmission)
      .map((server: Bun.Server<undefined>): Promise<void> => server.stop(true)),
  );
});

describe("stable-diffusion.cpp multi-ControlNet", (): void => {
  test("accepts ordered lists of one, two and four guides, including repeated models", (): void => {
    const request: JobCreateRequest = decode(MultiRequest);
    const depth: JobControlNetSelection = Guide.depth;
    const pose: JobControlNetSelection = Guide.pose;
    const edge: JobControlNetSelection = Guide.edge;
    expect(referencedImageIds(request)).toEqual([
      BaseRequest.image.imageId,
      BaseRequest.mask.imageId,
      depth.image.imageId,
      pose.image.imageId,
      edge.image.imageId,
      Guide.clothing.image.imageId,
    ]);
    expect(requiredFeatures(request)).toContain(ModelFeature.multiControlNet);
    expect(
      decode({ ...MultiRequest, controlNets: [depth] }).controlNets,
    ).toEqual([depth]);
    expect(
      decode({ ...MultiRequest, controlNets: [edge, depth] }).controlNets,
    ).toEqual([edge, depth]);
    expect(request.controlNets).toEqual(Guides);
    expect(
      (): JobCreateRequest => decode({ ...MultiRequest, controlNets: [] }),
    ).toThrow();
    expect(
      (): JobCreateRequest =>
        decode({
          ...MultiRequest,
          controlNets: [
            depth,
            { ...pose, strength: TestValue.invalidStrength },
            edge,
          ],
        }),
    ).toThrow();
    expect(
      (): JobCreateRequest =>
        decode({ ...MultiRequest, controlNet: { image: pose.image } }),
    ).toThrow();
    expect(
      (): JobCreateRequest => decode({ ...MultiRequest, hires: {} }),
    ).toThrow();
    expect(
      (): JobCreateRequest =>
        decode({ ...MultiRequest, mode: JobMode.imageToImage }),
    ).toThrow();
  });

  test("maps the native capability independently of the old single control", (): void => {
    const capabilities: EngineCapabilities = toEngineCapabilities({
      control_net_models: Registered,
      features_by_mode: {
        [StableDiffusionJobKind.imageGeneration]: {
          [StableDiffusionFeature.controlImage]: true,
          [StableDiffusionFeature.controlImages]: true,
        },
      },
      output_formats_by_mode: {},
      supported_modes: [StableDiffusionJobKind.imageGeneration],
    });
    expect(capabilities.features).toEqual([
      EngineFeature.controlNet,
      EngineFeature.multiControlNet,
    ]);
    expect(capabilities.controlNetModels).toEqual(Registered);
  });

  test("only admits guide model IDs published by the engine", async (): Promise<void> => {
    await expect(
      Effect.runPromise(
        validateSelections(
          MultiRequest,
          createModelViewFixture({ controlNetModels: Registered }),
        ),
      ),
    ).resolves.toBeUndefined();
    await expect(
      Effect.runPromise(
        validateSelections(
          MultiRequest,
          createModelViewFixture({
            controlNetModels: [Guide.edge.model],
          }),
        ),
      ),
    ).rejects.toThrow(JobMessage.unknownControlNet);
    await expect(
      Effect.runPromise(
        validateSelections(MultiRequest, createModelViewFixture()),
      ),
    ).rejects.toThrow(JobMessage.unknownControlNet);
  });

  test("bounds bytes and pixels even when a guide image is reused", async (): Promise<void> => {
    const guide: JobControlNetSelection = Guide.depth;
    const job: JobCreateRequest = decode({
      ...BaseRequest,
      controlNets: [guide, guide],
    });
    const inputs: MemoryInputRegistry = createMemoryInputRepository(
      referencedImageIds(job).map(createInputImageFixture),
    );
    const limits: PlatformConfig["limits"] =
      createPlatformConfigFixture(TestTempRoot).limits;
    await expect(
      Effect.runPromise(
        validateImages(inputs.repository, job, {
          ...limits,
          maxImageBytes: TestValue.restrictedBytes,
        }),
      ),
    ).rejects.toThrow(JobMessage.controlNetsImageBytesExceeded);
    await expect(
      Effect.runPromise(
        validateImages(inputs.repository, job, {
          ...limits,
          maxInputPixels: TestValue.restrictedPixels,
        }),
      ),
    ).rejects.toThrow(JobMessage.controlNetsPixelsExceeded);
  });

  test("submits one asynchronous JSON job and preserves the caller's guide order", async (): Promise<void> => {
    const submissions: unknown[] = [];
    const server: Bun.Server<undefined> = Bun.serve({
      /**
       * Captures actual HTTP submissions before acknowledging the job.
       * @param {Request} request - JSON request issued by the adapter.
       * @return {Promise<Response>} Native job acknowledgement.
       */
      fetch: async (request: Request): Promise<Response> => {
        expect(new URL(request.url).pathname).toBe(
          StableDiffusionEndpoint.imageGeneration,
        );
        submissions.push(await request.json());
        return Response.json(Acknowledgement, {
          status: StableDiffusionHttp.accepted,
        });
      },
      port: TestValue.port,
    });
    servers.push(server);
    const engine: EngineConfig = {
      ...getFirstEngineFixture(createPlatformConfigFixture(TestTempRoot)),
      url: server.url.origin,
    };
    const generation: EngineGenerationRequest = createGenerationFixture(
      decode(MultiRequest),
      { images: Images },
    );
    await expect(submit(engine, generation)).resolves.toEqual({
      id: TestRemoteJobId.adapter,
    });

    const pose: JobControlNetSelection = Guide.pose;
    await submit(engine, {
      ...generation,
      job: decode({
        ...BaseRequest,
        controlNet: { image: pose.image, strength: pose.strength },
      }),
    });
    await expect(submit(engine, { ...generation, images: {} })).rejects.toThrow(
      StableDiffusionMessage.missingControlImages,
    );

    expect(submissions).toHaveLength(TestValue.submissions);
    expect(submissions[TestValue.multiSubmission]).toMatchObject({
      controls: Guides.map((guide: JobControlNetSelection): unknown => ({
        image: Images[guide.image.imageId],
        model: guide.model,
        ...(Predicate.isUndefined(guide.promptPriority)
          ? {}
          : { prompt_priority: guide.promptPriority }),
        strength: guide.strength,
      })),
      init_image: Images[BaseRequest.image.imageId],
      mask_image: Images[BaseRequest.mask.imageId],
      sample_params: { sample_steps: BaseRequest.steps },
      strength: BaseRequest.strength,
    });
    expect(submissions[TestValue.legacySubmission]).toMatchObject({
      control_image: Images[pose.image.imageId],
      control_strength: pose.strength,
    });
  });
});
