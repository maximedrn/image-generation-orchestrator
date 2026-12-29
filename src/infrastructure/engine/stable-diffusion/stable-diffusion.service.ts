import type { EngineConfig } from "@app/core/config/config.types";
import { EngineProtocolError } from "@app/core/errors/error.types";
import { EngineFeature } from "@app/infrastructure/engine/engine.constants";
import type {
  EngineGatewayError,
  EngineGatewayShape,
} from "@app/infrastructure/engine/engine.interface";
import type {
  EngineCapabilities,
  EngineGenerationRequest,
  EngineJob,
  EngineSubmission,
} from "@app/infrastructure/engine/engine.types";
import { toCatalogRequest } from "@app/infrastructure/engine/stable-diffusion/mapping/catalog-request.mapping";
import {
  toEngineCapabilities,
  toEngineJob,
} from "@app/infrastructure/engine/stable-diffusion/mapping/response.mapping";
import {
  StableDiffusionCatalog,
  StableDiffusionEndpoint,
  StableDiffusionHttp,
  StableDiffusionJobAction,
  StableDiffusionJobStatus,
  StableDiffusionMessage,
} from "@app/infrastructure/engine/stable-diffusion/protocol/native.constants";
import {
  StableDiffusionCapabilitiesSchema,
  StableDiffusionJobSchema,
  StableDiffusionJobSubmissionSchema,
} from "@app/infrastructure/engine/stable-diffusion/protocol/native.schema";
import type {
  StableDiffusionCapabilities,
  StableDiffusionImageGenerationRequest,
  StableDiffusionJob,
  StableDiffusionJobSubmission,
} from "@app/infrastructure/engine/stable-diffusion/protocol/native.types";
import { requestDecodedStableDiffusion } from "@app/infrastructure/engine/stable-diffusion/transport/http-client";
import { subscribeStableDiffusionJob } from "@app/infrastructure/engine/stable-diffusion/transport/job-events";
import type { JobCreateRequest } from "@app/modules/jobs/job.types";
import type { HttpClient } from "@effect/platform";
import { Effect, Option, Predicate, Stream } from "effect";

/**
 * Builds an encoded native job path safe for URL interpolation.
 *
 * @param {string} remoteJobId - Native job identifier.
 * @param {string | undefined} action - Optional native job action segment.
 * @returns {string} Encoded native API job path.
 */
const stableDiffusionJobPath = (
  remoteJobId: string,
  action?: string,
): string => {
  const encodedRemoteJobId: string = encodeURIComponent(remoteJobId);
  const basePath: string = `${StableDiffusionEndpoint.jobs}/${encodedRemoteJobId}`;
  return Option.match(Option.fromNullable(action), {
    onNone: (): string => basePath,
    onSome: (segment: string): string => `${basePath}/${segment}`,
  });
};

/**
 * Cancels one native stable-diffusion.cpp asynchronous job.
 *
 * @param {HttpClient.HttpClient} client - Effect HTTP client.
 * @param {EngineConfig} engine - Target engine.
 * @param {string} remoteJobId - Native job identifier.
 * @returns {Effect.Effect<EngineJob, EngineGatewayError>} Provider-neutral job.
 */
const cancelStableDiffusionJob = (
  client: HttpClient.HttpClient,
  engine: EngineConfig,
  remoteJobId: string,
): Effect.Effect<EngineJob, EngineGatewayError> =>
  requestDecodedStableDiffusion<StableDiffusionJob>(client, engine, {
    body: undefined,
    expectedStatus: StableDiffusionHttp.ok,
    method: StableDiffusionHttp.methodPost,
    path: stableDiffusionJobPath(remoteJobId, StableDiffusionJobAction.cancel),
    schema: StableDiffusionJobSchema,
  }).pipe(Effect.map((job: StableDiffusionJob): EngineJob => toEngineJob(job)));

/**
 * Reads native stable-diffusion.cpp capabilities.
 *
 * @param {HttpClient.HttpClient} client - Effect HTTP client.
 * @param {EngineConfig} engine - Target engine.
 * @returns {Effect.Effect<EngineCapabilities, EngineGatewayError>} Capabilities.
 */
const getStableDiffusionCapabilities = (
  client: HttpClient.HttpClient,
  engine: EngineConfig,
): Effect.Effect<EngineCapabilities, EngineGatewayError> =>
  requestDecodedStableDiffusion<StableDiffusionCapabilities>(client, engine, {
    body: undefined,
    expectedStatus: StableDiffusionHttp.ok,
    method: StableDiffusionHttp.methodGet,
    path: StableDiffusionEndpoint.capabilities,
    schema: StableDiffusionCapabilitiesSchema,
  }).pipe(
    Effect.flatMap(
      (
        capabilities: StableDiffusionCapabilities,
      ): Effect.Effect<EngineCapabilities, EngineGatewayError> => {
        if (!capabilities.generation_model_selection) {
          return Effect.fail(
            new EngineProtocolError({
              engineId: engine.id,
              message: StableDiffusionMessage.modelSelectionUnavailable,
            }),
          );
        }
        if (!capabilities.job_event_stream) {
          return Effect.fail(
            new EngineProtocolError({
              engineId: engine.id,
              message: StableDiffusionMessage.missingEventStream,
            }),
          );
        }
        const reported: EngineCapabilities = toEngineCapabilities(capabilities);

        const controlNetModels: readonly string[] = Object.keys(
          engine.modelAssets?.controlnets ?? {},
        );
        return Effect.succeed({
          ...reported,
          controlNetModels,
          features: [
            EngineFeature.imageToImage,
            EngineFeature.inpaint,
            EngineFeature.lora,
            EngineFeature.hires,
            ...(controlNetModels.length >=
            StableDiffusionCatalog.minimumGuideCount
              ? [EngineFeature.multiControlNet]
              : []),
          ],
          supportsImageGeneration: true,
        });
      },
    ),
  );

/**
 * Polls one native stable-diffusion.cpp asynchronous job.
 *
 * @param {HttpClient.HttpClient} client - Effect HTTP client.
 * @param {EngineConfig} engine - Target engine.
 * @param {string} remoteJobId - Native job identifier.
 * @param {JobCreateRequest | undefined} request - Plan for the sampling passes.
 * @returns {Effect.Effect<EngineJob, EngineGatewayError>} Provider-neutral job.
 */
const pollStableDiffusionJob = (
  client: HttpClient.HttpClient,
  engine: EngineConfig,
  remoteJobId: string,
  request?: JobCreateRequest,
): Effect.Effect<EngineJob, EngineGatewayError> =>
  requestDecodedStableDiffusion<StableDiffusionJob>(client, engine, {
    body: undefined,
    expectedStatus: StableDiffusionHttp.ok,
    method: StableDiffusionHttp.methodGet,
    path: stableDiffusionJobPath(remoteJobId),
    schema: StableDiffusionJobSchema,
  }).pipe(
    Effect.map(
      (job: StableDiffusionJob): EngineJob => toEngineJob(job, request),
    ),
  );

/**
 * Submits one image-generation request to stable-diffusion.cpp.
 *
 * @param {HttpClient.HttpClient} client - Effect HTTP client.
 * @param {EngineConfig} engine - Target engine.
 * @param {EngineGenerationRequest} generation - Generation with resolved refs.
 * @returns {Effect.Effect<EngineSubmission, EngineGatewayError>} Submission id.
 */
const submitStableDiffusionJob = (
  client: HttpClient.HttpClient,
  engine: EngineConfig,
  generation: EngineGenerationRequest,
): Effect.Effect<EngineSubmission, EngineGatewayError> => {
  const nativeRequest: StableDiffusionImageGenerationRequest = toCatalogRequest(
    engine,
    generation,
  );
  if (
    Predicate.isNotUndefined(generation.job.controlNets) &&
    nativeRequest.controls?.length !== generation.job.controlNets.length
  ) {
    return Effect.fail(
      new EngineProtocolError({
        engineId: engine.id,
        message: StableDiffusionMessage.missingControlImages,
      }),
    );
  }
  return requestDecodedStableDiffusion<StableDiffusionJobSubmission>(
    client,
    engine,
    {
      body: nativeRequest,
      expectedStatus: StableDiffusionHttp.accepted,
      method: StableDiffusionHttp.methodPost,
      path: StableDiffusionEndpoint.imageGeneration,
      schema: StableDiffusionJobSubmissionSchema,
    },
  ).pipe(
    Effect.map(
      (submission: StableDiffusionJobSubmission): EngineSubmission => ({
        id: submission.id,
      }),
    ),
  );
};

/**
 * Builds the stable-diffusion.cpp implementation of the provider-neutral port.
 *
 * @param {HttpClient.HttpClient} client - Effect HTTP client.
 * @returns {EngineGatewayShape} Concrete stable-diffusion.cpp adapter.
 */
const createStableDiffusionGateway = (
  client: HttpClient.HttpClient,
): EngineGatewayShape => ({
  cancel: cancelStableDiffusionJob.bind(undefined, client),
  capabilities: getStableDiffusionCapabilities.bind(undefined, client),
  /**
   * Reads progress over SSE and fetches the image once after completion.
   * @param {EngineConfig} engine - Target inference engine.
   * @param {string} remoteJobId - Native job identifier.
   * @param {JobCreateRequest} request - Admitted generation parameters.
   * @return {Stream.Stream<EngineJob, EngineGatewayError>} Native job updates.
   */
  observe: (
    engine: EngineConfig,
    remoteJobId: string,
    request: JobCreateRequest,
  ): Stream.Stream<EngineJob, EngineGatewayError> =>
    subscribeStableDiffusionJob(
      client,
      engine,
      stableDiffusionJobPath(remoteJobId, StableDiffusionJobAction.events),
      (): Effect.Effect<EngineJob, EngineGatewayError> =>
        pollStableDiffusionJob(client, engine, remoteJobId, request),
    ).pipe(
      Stream.mapEffect(
        (
          job: StableDiffusionJob,
        ): Effect.Effect<EngineJob, EngineGatewayError> =>
          job.status === StableDiffusionJobStatus.completed
            ? pollStableDiffusionJob(client, engine, remoteJobId, request)
            : Effect.succeed(toEngineJob(job, request)),
      ),
    ),
  poll: pollStableDiffusionJob.bind(undefined, client),
  submit: submitStableDiffusionJob.bind(undefined, client),
});

export {
  cancelStableDiffusionJob,
  createStableDiffusionGateway,
  getStableDiffusionCapabilities,
  pollStableDiffusionJob,
  stableDiffusionJobPath,
  submitStableDiffusionJob,
};
