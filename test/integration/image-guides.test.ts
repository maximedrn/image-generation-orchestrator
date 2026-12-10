import { afterEach, describe, expect, test } from "bun:test";
import type { Server } from "node:http";
import { HttpHeader } from "@app/core/http/http.constants";
import { ImageMessage } from "@app/modules/images/image.constants";
import { OutputMimeType } from "@app/modules/jobs/job.constants";
import { HttpStatus } from "@nestjs/common";
import type { NestFastifyApplication } from "@nestjs/platform-fastify";
import {
  type ApiApp,
  AuthHeader,
  closeApiApps,
  listenApiApp,
  openApiApp,
} from "@test/fixtures/api-app.fixture";
import { TestCaller, TestHttpMethod } from "@test/fixtures/test.constants";
import type { LightMyRequestResponse } from "fastify";

/** Fixed fixture endpoints and safe caller header. */
const Fixture = {
  all: "/v1/images/guides?guides=all",
  connectionTimeoutMs: 50,
  encoding: "base64",
  enginePrefix: "/engine/",
  first: 0,
  guideDelayMs: 200,
  host: "127.0.0.1",
  invalid: "/v1/images/guides?guides=other",
  jsonContentType: "application/json",
  png: "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aE1sAAAAASUVORK5CYII=",
  port: 0,
  pose: "/v1/images/guides?guides=pose",
  redirectPath: "/redirected",
  upstreamCalls: 1,
  upstreamDetails: "private annotator failure",
  upstreamPath: "/engine/sdcpp/v1/image_guides?guides=all",
} as const;

/** Byte-for-byte request image. */
const Payload: Buffer<ArrayBuffer> = Buffer.from(Fixture.png, Fixture.encoding);

/** Disposable transport fixtures. */
const opened: ApiApp[] = [];
/** Servers running only for the current test. */
const annotators: Bun.Server<undefined>[] = [];

/**
 * Response produced by a local annotator stub.
 * @param {Request} request - Captured request.
 * @return {Response | Promise<Response>} Simulated annotation response.
 */
type AnnotatorReply = (request: Request) => Response | Promise<Response>;

/**
 * Opens a real application and routes annotation to a local HTTP stub.
 * @param {AnnotatorReply} reply - Stub reply.
 * @return {Promise<NestFastifyApplication>} Initialized test application.
 */
const openWithAnnotator = (
  reply: AnnotatorReply,
): Promise<NestFastifyApplication> => {
  const server: Bun.Server<undefined> = Bun.serve({
    /**
     * Handles incoming test requests.
     * @param {Request} request - Captured annotator request.
     * @return {Response | Promise<Response>} Stub response.
     */
    fetch: reply,
    hostname: Fixture.host,
    port: Fixture.port,
  });
  annotators.push(server);
  return openApiApp(opened, {
    engineUrl: `${server.url.origin}${Fixture.enginePrefix}`,
  });
};

/**
 * Calls the guide route with the raw fixture.
 * @param {NestFastifyApplication} app - Initialized app.
 * @param {string} url - Path and selection query.
 * @param {boolean} authorized - Whether to include fixture credentials.
 * @return {Promise<LightMyRequestResponse>} Captured HTTP response.
 */
const annotate = (
  app: NestFastifyApplication,
  url: string,
  authorized: boolean = true,
): Promise<LightMyRequestResponse> =>
  app.inject({
    headers: {
      ...(authorized ? AuthHeader : {}),
      [HttpHeader.contentType]: OutputMimeType.png,
    },
    method: TestHttpMethod.post,
    payload: Payload,
    url,
  });

afterEach(async (): Promise<void> => {
  await closeApiApps(opened);
  await Promise.all(
    annotators
      .splice(Fixture.first)
      .map((server: Bun.Server<undefined>): Promise<void> => server.stop(true)),
  );
});

describe("internal image guides transport", (): void => {
  test("forwards raw PNG bytes and platform bearer credentials to the fixed endpoint", async (): Promise<void> => {
    const app: NestFastifyApplication = await openWithAnnotator(
      async (request: Request): Promise<Response> => {
        const url: URL = new URL(request.url);
        expect(url.pathname + url.search).toBe(Fixture.upstreamPath);
        expect(request.method).toBe(TestHttpMethod.post);
        expect(request.headers.get(HttpHeader.authorization)).toBe(
          TestCaller.bearerHeader,
        );
        expect(request.headers.get(HttpHeader.contentType)).toBe(
          OutputMimeType.png,
        );
        expect(Buffer.from(await request.arrayBuffer())).toEqual(Payload);
        return Response.json({
          depth: Fixture.png,
          pose: null,
          softedge: Fixture.png,
        });
      },
    );
    const response: LightMyRequestResponse = await annotate(app, Fixture.all);
    expect(response.statusCode).toBe(HttpStatus.OK);
    expect(response.json()).toEqual({
      depth: Fixture.png,
      pose: null,
      softedge: Fixture.png,
    });
  });

  test("protects the route and validates the requested mode", async (): Promise<void> => {
    const app: NestFastifyApplication = await openWithAnnotator(
      (): Response => Response.json({ pose: null }),
    );
    expect((await annotate(app, Fixture.pose, false)).statusCode).toBe(
      HttpStatus.UNAUTHORIZED,
    );
    expect((await annotate(app, Fixture.invalid)).statusCode).toBe(
      HttpStatus.BAD_REQUEST,
    );
    const valid: LightMyRequestResponse = await annotate(app, Fixture.pose);
    expect(valid.statusCode).toBe(HttpStatus.OK);
    expect(valid.json()).toEqual({ pose: null });
  });

  test("rejects a JSON body before contacting the engine", async (): Promise<void> => {
    const calls: Request[] = [];
    const app: NestFastifyApplication = await openWithAnnotator(
      (request: Request): Response => {
        calls.push(request);
        return Response.json({ pose: null });
      },
    );
    const response: LightMyRequestResponse = await app.inject({
      headers: {
        ...AuthHeader,
        [HttpHeader.contentType]: Fixture.jsonContentType,
      },
      method: TestHttpMethod.post,
      payload: { image: Fixture.png },
      url: Fixture.pose,
    });
    expect(response.statusCode).toBe(HttpStatus.BAD_REQUEST);
    expect(response.body).toContain(ImageMessage.rawBody);
    expect(calls).toEqual([]);
  });

  test("keeps the HTTP connection open while the engine produces guides", async (): Promise<void> => {
    const app: NestFastifyApplication = await openWithAnnotator(
      async (): Promise<Response> => {
        await Bun.sleep(Fixture.guideDelayMs);
        return Response.json({ pose: null });
      },
    );
    const server: Server = app.getHttpServer();
    server.setTimeout(Fixture.connectionTimeoutMs);
    const baseUrl: string = await listenApiApp(app);
    const response: Response = await fetch(new URL(Fixture.pose, baseUrl), {
      body: Payload,
      headers: { ...AuthHeader, [HttpHeader.contentType]: OutputMimeType.png },
      method: TestHttpMethod.post,
    });
    expect(response.status).toBe(HttpStatus.OK);
    expect(await response.json()).toEqual({ pose: null });
  });

  test("maps upstream failures to a retryable 503 without sending private details", async (): Promise<void> => {
    const app: NestFastifyApplication = await openWithAnnotator(
      (): Response =>
        Response.json(
          { detail: Fixture.upstreamDetails },
          { status: HttpStatus.SERVICE_UNAVAILABLE },
        ),
    );
    const response: LightMyRequestResponse = await annotate(app, Fixture.pose);
    expect(response.statusCode).toBe(HttpStatus.SERVICE_UNAVAILABLE);
    expect(response.body).not.toContain(Fixture.upstreamDetails);
  });

  test("rejects incomplete annotations and never follows upstream redirects", async (): Promise<void> => {
    const incomplete: NestFastifyApplication = await openWithAnnotator(
      (): Response => Response.json({ pose: null }),
    );
    expect((await annotate(incomplete, Fixture.all)).statusCode).toBe(
      HttpStatus.SERVICE_UNAVAILABLE,
    );

    const calls: URL[] = [];
    const redirected: NestFastifyApplication = await openWithAnnotator(
      (request: Request): Response => {
        const url: URL = new URL(request.url);
        calls.push(url);
        return url.pathname === Fixture.redirectPath
          ? Response.json({ pose: null })
          : Response.redirect(new URL(Fixture.redirectPath, url));
      },
    );
    expect((await annotate(redirected, Fixture.pose)).statusCode).toBe(
      HttpStatus.SERVICE_UNAVAILABLE,
    );
    expect(calls).toHaveLength(Fixture.upstreamCalls);
  });
});
