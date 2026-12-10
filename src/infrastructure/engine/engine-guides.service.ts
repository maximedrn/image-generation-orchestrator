import type { EngineConfig } from "@app/core/config/config.types";
import { EngineUnavailableError } from "@app/core/errors/error.types";
import { HttpSegment, ImageGuideTimeout } from "@app/core/http/http.constants";
import {
  StableDiffusionEndpoint,
  StableDiffusionHttp,
} from "@app/infrastructure/engine/stable-diffusion/stable-diffusion.constants";
import { buildStableDiffusionRequest } from "@app/infrastructure/engine/stable-diffusion/stable-diffusion.helpers";
import {
  FetchHttpClient,
  type HttpClient,
  HttpClientRequest,
  type HttpClientResponse,
} from "@effect/platform";
import { Duration, Effect, Stream } from "effect";

/** Limits and status message for a guide response. */
const GuideResponse = {
  empty: "",
  noBytes: 0,
  redirect: "manual",
  unavailable: "image guide extraction is unavailable",
} as const;

/** Data and bounds for one engine guide request. */
interface EngineGuideRequest {
  readonly apiKey: string;
  readonly bytes: Uint8Array;
  readonly contentType: string;
  readonly maxBytes: number;
  readonly mode: string;
}

/** Bounded decoded response text and its byte count so far. */
interface GuideBody {
  readonly bytes: number;
  readonly text: string;
}

/** Starting state for reading one response. */
const EmptyGuideBody: GuideBody = {
  bytes: GuideResponse.noBytes,
  text: GuideResponse.empty,
};

/**
 * Discards upstream failure details before they can be logged or returned.
 *
 * @return {EngineUnavailableError} Generic retryable guide failure.
 */
const imageGuidesUnavailable = (): EngineUnavailableError =>
  new EngineUnavailableError({
    message: GuideResponse.unavailable,
  });

/**
 * Reads decoded response bytes incrementally within a fixed upper bound.
 *
 * @param {HttpClientResponse.HttpClientResponse} response - Engine response.
 * @param {number} maxBytes - Upper bound for response bytes.
 * @return {Effect.Effect<string, EngineUnavailableError>} Buffered JSON text.
 */
const readGuideBody = (
  response: HttpClientResponse.HttpClientResponse,
  maxBytes: number,
): Effect.Effect<string, EngineUnavailableError> => {
  const decoder: TextDecoder = new TextDecoder();
  return response.stream.pipe(
    Stream.runFoldEffect(
      EmptyGuideBody,
      (
        body: GuideBody,
        chunk: Uint8Array,
      ): Effect.Effect<GuideBody, EngineUnavailableError> => {
        const bytes: number = body.bytes + chunk.byteLength;
        return bytes > maxBytes
          ? Effect.fail(imageGuidesUnavailable())
          : Effect.succeed({
              bytes,
              text: body.text + decoder.decode(chunk, { stream: true }),
            });
      },
    ),
    Effect.map((body: GuideBody): string => body.text + decoder.decode()),
    Effect.mapError(imageGuidesUnavailable),
  );
};

/**
 * Sends a validated image to the engine and reads its bounded guide response.
 *
 * @param {HttpClient.HttpClient} client - Effect HTTP client.
 * @param {EngineConfig} engine - Configured generation engine.
 * @param {EngineGuideRequest} guide - Image and transport parameters.
 * @return {Effect.Effect<string, EngineUnavailableError>} Guide JSON text.
 */
const requestEngineImageGuides = (
  client: HttpClient.HttpClient,
  engine: EngineConfig,
  guide: EngineGuideRequest,
): Effect.Effect<string, EngineUnavailableError> => {
  const request: HttpClientRequest.HttpClientRequest =
    buildStableDiffusionRequest(
      engine,
      StableDiffusionEndpoint.imageGuides,
      StableDiffusionHttp.methodPost,
      undefined,
    ).pipe(
      HttpClientRequest.setUrlParam(HttpSegment.guides, guide.mode),
      HttpClientRequest.bodyUint8Array(guide.bytes, guide.contentType),
      HttpClientRequest.bearerToken(guide.apiKey),
    );
  return client.execute(request).pipe(
    Effect.flatMap(
      (
        response: HttpClientResponse.HttpClientResponse,
      ): Effect.Effect<string, EngineUnavailableError> =>
        response.status === StableDiffusionHttp.ok
          ? readGuideBody(response, guide.maxBytes)
          : Effect.fail(imageGuidesUnavailable()),
    ),
    Effect.timeout(Duration.millis(ImageGuideTimeout.engineMs)),
    Effect.mapError(imageGuidesUnavailable),
    Effect.scoped,
    Effect.provideService(FetchHttpClient.RequestInit, {
      redirect: GuideResponse.redirect,
    }),
  );
};

export { imageGuidesUnavailable, requestEngineImageGuides };
