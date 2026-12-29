import { expect, test } from "bun:test";
import type { EngineConfig } from "@app/core/config/config.types";
import { ErrorTag } from "@app/core/errors/error.constants";
import { EngineJobStatus } from "@app/infrastructure/engine/engine.constants";
import type { EngineGatewayError } from "@app/infrastructure/engine/engine.interface";
import type { EngineJob } from "@app/infrastructure/engine/engine.types";
import {
  StableDiffusionEvents,
  StableDiffusionHttp,
  StableDiffusionJobAction,
  StableDiffusionJobKind,
  StableDiffusionJobStatus,
  StableDiffusionMessage,
} from "@app/infrastructure/engine/stable-diffusion/protocol/native.constants";
import type { StableDiffusionJob } from "@app/infrastructure/engine/stable-diffusion/protocol/native.types";
import {
  createStableDiffusionGateway,
  stableDiffusionJobPath,
} from "@app/infrastructure/engine/stable-diffusion/stable-diffusion.service";
import { OutputFormat } from "@app/modules/jobs/job.constants";
import {
  HttpClient,
  type HttpClientRequest,
  HttpClientResponse,
} from "@effect/platform";
import {
  createPlatformConfigFixture,
  getFirstEngineFixture,
  JobRequestFixture,
} from "@test/fixtures/platform.fixture";
import {
  TestImagePayload,
  TestRemoteJobId,
  TestTempRoot,
} from "@test/fixtures/test.constants";
import {
  Chunk,
  Duration,
  Effect,
  Stream,
  TestClock,
  TestContext,
} from "effect";

/** Configured inference server intercepted by the test client. */
const Engine: EngineConfig = getFirstEngineFixture(
  createPlatformConfigFixture(TestTempRoot),
);

/** Native event headers, paths and payload values used by the stub. */
const EventRoute = {
  closedMessage: "socket closed",
  created: 1,
  frameBreak: "\n\n",
  headers: {
    [StableDiffusionHttp.headerContentType]: StableDiffusionEvents.contentType,
  },
  heartbeat: ": heartbeat",
  imageIndex: 0,
  malformedFrame: `${StableDiffusionEvents.dataPrefix}{\n\n`,
  path: stableDiffusionJobPath(
    TestRemoteJobId.adapter,
    StableDiffusionJobAction.events,
  ),
  queuePosition: 0,
} as const;

/** Native job that remains present when its event endpoint is missing. */
const Snapshot: StableDiffusionJob = {
  completed: null,
  created: EventRoute.created,
  error: null,
  id: TestRemoteJobId.adapter,
  kind: StableDiffusionJobKind.imageGeneration,
  queue_position: EventRoute.queuePosition,
  result: null,
  started: null,
  status: StableDiffusionJobStatus.generating,
};

/**
 * Selects an in-memory web response for a native engine request.
 * @param {string} path - Native request path.
 * @return {Response} Stub response.
 */
type Route = (path: string) => Response;

/**
 * Routes requests to in-memory web responses through the Effect HTTP API.
 * @param {Route} route - Stub response per request.
 * @return {HttpClient.HttpClient} Client that never opens a socket.
 */
const respondWith = (route: Route): HttpClient.HttpClient =>
  HttpClient.make(
    /**
     * Converts a fixture response into a platform HTTP response.
     * @param {HttpClientRequest.HttpClientRequest} request - Client request.
     * @param {URL} url - Resolved request URL.
     * @return {Effect.Effect<HttpClientResponse.HttpClientResponse>} Stub.
     */
    (
      request: HttpClientRequest.HttpClientRequest,
      url: URL,
    ): Effect.Effect<HttpClientResponse.HttpClientResponse> =>
      Effect.sync(
        (): HttpClientResponse.HttpClientResponse =>
          HttpClientResponse.fromWeb(request, route(url.pathname)),
      ),
  );

/**
 * Runs the adapter stream and exposes its typed failure for assertions.
 * @param {HttpClient.HttpClient} client - Stub engine transport.
 * @return {Effect.Effect<EngineGatewayError, void>} Public adapter failure.
 */
const streamFailure = (
  client: HttpClient.HttpClient,
): Effect.Effect<EngineGatewayError, void> =>
  createStableDiffusionGateway(client)
    .observe(Engine, Snapshot.id, JobRequestFixture)
    .pipe(Stream.runDrain, Effect.flip);

test("streams progress and fetches the terminal image once", async (): Promise<void> => {
  const paths: string[] = [];
  const completed: StableDiffusionJob = {
    ...Snapshot,
    status: StableDiffusionJobStatus.completed,
  };
  const eventBody: string = [
    StableDiffusionEvents.dataPrefix + JSON.stringify(Snapshot),
    EventRoute.heartbeat,
    StableDiffusionEvents.dataPrefix + JSON.stringify(completed),
    EventRoute.frameBreak,
  ].join(EventRoute.frameBreak);
  const transport: HttpClient.HttpClient = respondWith(
    (path: string): Response => {
      paths.push(path);
      return path === EventRoute.path
        ? new Response(eventBody, { headers: EventRoute.headers })
        : Response.json({
            ...completed,
            result: {
              images: [
                {
                  b64_json: TestImagePayload.hello,
                  index: EventRoute.imageIndex,
                },
              ],
              output_format: OutputFormat.png,
            },
          });
    },
  );
  const jobs: Chunk.Chunk<EngineJob> = await Effect.runPromise(
    createStableDiffusionGateway(transport)
      .observe(Engine, Snapshot.id, JobRequestFixture)
      .pipe(Stream.runCollect),
  );
  expect(Chunk.toReadonlyArray(jobs)).toMatchObject([
    { result: null, status: EngineJobStatus.running },
    {
      result: { images: [{ base64: TestImagePayload.hello }] },
      status: EngineJobStatus.succeeded,
    },
  ]);
  expect(paths).toEqual([EventRoute.path, stableDiffusionJobPath(Snapshot.id)]);
});

test("probes a missing event endpoint once while the job remains present", async (): Promise<void> => {
  const paths: string[] = [];
  const transport: HttpClient.HttpClient = respondWith(
    (path: string): Response => {
      paths.push(path);
      return path === EventRoute.path
        ? new Response(null, { status: StableDiffusionHttp.notFound })
        : Response.json(Snapshot);
    },
  );
  const failure: EngineGatewayError = await Effect.runPromise(
    streamFailure(transport),
  );
  expect(failure).toMatchObject({
    _tag: ErrorTag.engineProtocol,
    engineId: Engine.id,
    message: StableDiffusionMessage.missingEventStream,
  });
  expect(paths).toEqual([EventRoute.path, stableDiffusionJobPath(Snapshot.id)]);
});

test("propagates a missing job found by the snapshot probe", async (): Promise<void> => {
  const transport: HttpClient.HttpClient = respondWith(
    (): Response =>
      new Response(null, { status: StableDiffusionHttp.notFound }),
  );
  const failure: EngineGatewayError = await Effect.runPromise(
    streamFailure(transport),
  );
  expect(failure).toMatchObject({
    _tag: ErrorTag.engineJobNotFound,
    engineId: Engine.id,
  });
});

test("reports a saturated event endpoint as busy", async (): Promise<void> => {
  const transport: HttpClient.HttpClient = respondWith(
    (): Response =>
      new Response(null, { status: StableDiffusionHttp.unavailable }),
  );
  const failure: EngineGatewayError = await Effect.runPromise(
    streamFailure(transport),
  );
  expect(failure).toMatchObject({
    _tag: ErrorTag.engineBusy,
    engineId: Engine.id,
    message: StableDiffusionMessage.busy,
  });
});

test("propagates expiration reported directly by the event endpoint", async (): Promise<void> => {
  const transport: HttpClient.HttpClient = respondWith(
    (): Response => new Response(null, { status: StableDiffusionHttp.gone }),
  );
  const failure: EngineGatewayError = await Effect.runPromise(
    streamFailure(transport),
  );
  expect(failure).toMatchObject({
    _tag: ErrorTag.engineJobNotFound,
    engineId: Engine.id,
  });
});

test("requires a successful event response to advertise the SSE media type", async (): Promise<void> => {
  const transport: HttpClient.HttpClient = respondWith(
    (): Response => Response.json(Snapshot),
  );
  const failure: EngineGatewayError = await Effect.runPromise(
    streamFailure(transport),
  );
  expect(failure).toMatchObject({
    _tag: ErrorTag.engineProtocol,
    engineId: Engine.id,
    message: StableDiffusionMessage.missingEventStream,
  });
});

test("reports malformed SSE payloads as protocol failures", async (): Promise<void> => {
  const transport: HttpClient.HttpClient = respondWith(
    (): Response =>
      new Response(EventRoute.malformedFrame, { headers: EventRoute.headers }),
  );
  const failure: EngineGatewayError = await Effect.runPromise(
    streamFailure(transport),
  );
  expect(failure).toMatchObject({
    _tag: ErrorTag.engineProtocol,
    engineId: Engine.id,
    message: StableDiffusionMessage.missingEventStream,
  });
});

test("reports a failed response body as a disconnected stream", async (): Promise<void> => {
  const body: TransformStream<Uint8Array> = new TransformStream<Uint8Array>();
  await body.writable.abort(new Error(EventRoute.closedMessage));
  const transport: HttpClient.HttpClient = respondWith(
    (): Response =>
      new Response(body.readable, { headers: EventRoute.headers }),
  );
  const failure: EngineGatewayError = await Effect.runPromise(
    streamFailure(transport),
  );
  expect(failure).toMatchObject({
    _tag: ErrorTag.engineUnavailable,
    engineId: Engine.id,
    message: StableDiffusionMessage.streamDisconnected,
  });
});

test("reports a connection that exceeds the request deadline", async (): Promise<void> => {
  const transport: HttpClient.HttpClient = HttpClient.make(
    (): Effect.Effect<never> => Effect.never,
  );
  const failure: EngineGatewayError = await Effect.runPromise(
    streamFailure(transport).pipe(
      TestClock.adjustWith(Duration.seconds(Engine.requestTimeoutSeconds)),
      Effect.provide(TestContext.TestContext),
    ),
  );
  expect(failure).toMatchObject({
    _tag: ErrorTag.engineUnavailable,
    engineId: Engine.id,
    message: StableDiffusionMessage.streamDisconnected,
  });
});

test("requires an open stream to send frames or heartbeats before the idle deadline", async (): Promise<void> => {
  const body: ReadableStream<Uint8Array> = new ReadableStream<Uint8Array>();
  const transport: HttpClient.HttpClient = respondWith(
    (): Response => new Response(body, { headers: EventRoute.headers }),
  );
  const failure: EngineGatewayError = await Effect.runPromise(
    streamFailure(transport).pipe(
      TestClock.adjustWith(Duration.seconds(StableDiffusionEvents.idleSeconds)),
      Effect.provide(TestContext.TestContext),
    ),
  );
  expect(failure).toMatchObject({
    _tag: ErrorTag.engineUnavailable,
    engineId: Engine.id,
    message: StableDiffusionMessage.streamDisconnected,
  });
});
