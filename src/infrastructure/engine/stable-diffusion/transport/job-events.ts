import type { EngineConfig } from "@app/core/config/config.types";
import {
  EngineBusyError,
  EngineProtocolError,
  EngineUnavailableError,
} from "@app/core/errors/error.types";
import type { EngineGatewayError } from "@app/infrastructure/engine/engine.interface";
import {
  StableDiffusionEvents,
  StableDiffusionHttp,
  StableDiffusionMessage,
} from "@app/infrastructure/engine/stable-diffusion/protocol/native.constants";
import { StableDiffusionJobSchema } from "@app/infrastructure/engine/stable-diffusion/protocol/native.schema";
import type { StableDiffusionJob } from "@app/infrastructure/engine/stable-diffusion/protocol/native.types";
import {
  buildStableDiffusionRequest,
  decodeStableDiffusionResponse,
} from "@app/infrastructure/engine/stable-diffusion/transport/http-client";
import {
  Headers,
  type HttpClient,
  HttpClientRequest,
  type HttpClientResponse,
} from "@effect/platform";
import {
  Duration,
  Effect,
  Option,
  type ParseResult,
  Schema,
  Stream,
} from "effect";

/**
 * Reads a snapshot once to distinguish a missing stream from a lost job.
 * @return {Effect.Effect<unknown, EngineGatewayError>} The current snapshot.
 */
type ReadSnapshot = () => Effect.Effect<unknown, EngineGatewayError>;

/** Parsed native job updates and their transport failures. */
type JobEventStream = Stream.Stream<StableDiffusionJob, EngineGatewayError>;

/**
 * Decodes an individual JSON event before using it as job state.
 * @param {unknown} input - Untrusted event payload.
 * @return {Effect.Effect<StableDiffusionJob, ParseResult.ParseError>} Job data.
 */
const decodeEvent: (
  input: unknown,
) => Effect.Effect<StableDiffusionJob, ParseResult.ParseError> =
  Schema.decodeUnknown(Schema.parseJson(StableDiffusionJobSchema));

/**
 * Records a stream transport failure against the engine that owns it.
 * @param {EngineConfig} engine - Configured inference server.
 * @return {EngineUnavailableError} A reconnectable transport error.
 */
const disconnected = (engine: EngineConfig): EngineUnavailableError =>
  new EngineUnavailableError({
    engineId: engine.id,
    message: StableDiffusionMessage.streamDisconnected,
  });

/**
 * Reports a response that does not implement the native job stream contract.
 * @param {EngineConfig} engine - Configured inference server.
 * @return {EngineProtocolError} An invalid engine stream response.
 */
const invalidStream = (engine: EngineConfig): EngineProtocolError =>
  new EngineProtocolError({
    engineId: engine.id,
    message: StableDiffusionMessage.missingEventStream,
  });

/**
 * Decodes the native single-line SSE frames with a heartbeat idle deadline.
 * @param {HttpClientResponse.HttpClientResponse} response - Open event stream.
 * @param {EngineConfig} engine - Inference server that sent the frames.
 * @return {JobEventStream} Progress and terminal state frames.
 */
const decodeResponseEvents = (
  response: HttpClientResponse.HttpClientResponse,
  engine: EngineConfig,
): JobEventStream =>
  response.stream.pipe(
    Stream.mapError((): EngineUnavailableError => disconnected(engine)),
    Stream.timeoutFail(
      (): EngineUnavailableError => disconnected(engine),
      Duration.seconds(StableDiffusionEvents.idleSeconds),
    ),
    Stream.decodeText(),
    Stream.splitLines,
    Stream.filter((line: string): boolean =>
      line.startsWith(StableDiffusionEvents.dataPrefix),
    ),
    Stream.mapEffect(
      (line: string): Effect.Effect<StableDiffusionJob, EngineGatewayError> =>
        decodeEvent(line.slice(StableDiffusionEvents.dataPrefix.length)).pipe(
          Effect.mapError((): EngineProtocolError => invalidStream(engine)),
        ),
    ),
  );

/**
 * Selects the event stream or classifies the HTTP response as a typed failure.
 * @param {HttpClientResponse.HttpClientResponse} response - Engine response.
 * @param {EngineConfig} engine - Target inference server.
 * @param {ReadSnapshot} read - Confirms whether the remote job still exists.
 * @return {JobEventStream} Validated frames or the engine failure.
 */
const resolveEventResponse = (
  response: HttpClientResponse.HttpClientResponse,
  engine: EngineConfig,
  read: ReadSnapshot,
): JobEventStream => {
  if (response.status === StableDiffusionHttp.notFound)
    return Stream.fromEffect(
      read().pipe(Effect.zipRight(Effect.fail(invalidStream(engine)))),
    );
  if (response.status === StableDiffusionHttp.unavailable)
    return Stream.fail(
      new EngineBusyError({
        engineId: engine.id,
        message: StableDiffusionMessage.busy,
      }),
    );
  if (response.status !== StableDiffusionHttp.ok)
    return Stream.fromEffect(
      decodeStableDiffusionResponse(
        engine,
        StableDiffusionHttp.ok,
        StableDiffusionJobSchema,
        response,
      ),
    );
  const media: Option.Option<string> = Headers.get(
    response.headers,
    StableDiffusionHttp.headerContentType,
  );
  if (
    Option.isNone(media) ||
    !media.value.startsWith(StableDiffusionEvents.contentType)
  )
    return Stream.fail(invalidStream(engine));
  return decodeResponseEvents(response, engine);
};

/**
 * Subscribes to native engine state without transferring image data.
 * @param {HttpClient.HttpClient} client - Shared HTTP transport.
 * @param {EngineConfig} engine - Configured inference server.
 * @param {string} path - Encoded native job event URL path.
 * @param {ReadSnapshot} read - Probes a missing stream once.
 * @return {JobEventStream} Progress and terminal state frames.
 */
const subscribeStableDiffusionJob = (
  client: HttpClient.HttpClient,
  engine: EngineConfig,
  path: string,
  read: ReadSnapshot,
): JobEventStream => {
  const request: HttpClientRequest.HttpClientRequest =
    buildStableDiffusionRequest(
      engine,
      path,
      StableDiffusionHttp.methodGet,
      undefined,
    ).pipe(HttpClientRequest.accept(StableDiffusionEvents.contentType));

  return Stream.unwrapScoped(
    client.execute(request).pipe(
      Effect.timeout(Duration.seconds(engine.requestTimeoutSeconds)),
      Effect.mapError((): EngineUnavailableError => disconnected(engine)),
      Effect.map(
        (response: HttpClientResponse.HttpClientResponse): JobEventStream =>
          resolveEventResponse(response, engine, read),
      ),
    ),
  );
};

export { subscribeStableDiffusionJob };
