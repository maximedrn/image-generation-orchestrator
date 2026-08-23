import { describe, expect, test } from "bun:test";
import type { PlatformConfig } from "@app/core/config/config.types";
import { CoreModule } from "@app/core/core.module";
import { UnauthorizedError } from "@app/core/errors/error.types";
import { HttpEffectService } from "@app/core/http/http-effect.service";
import { mapPlatformErrorToHttp } from "@app/core/http/http-error.helpers";
import type { AppRuntime } from "@app/core/runtime/runtime.types";
import { registerImageParser } from "@app/modules/images/image.parser";
import type { InputImageResponse } from "@app/modules/images/image.types";
import { ImagesModule } from "@app/modules/images/images.module";
import { OutputMimeType } from "@app/modules/jobs/job.constants";
import type { ModelView } from "@app/modules/models/model.types";
import { ModelsModule } from "@app/modules/models/models.module";
import {
  FastifyAdapter,
  type NestFastifyApplication,
} from "@nestjs/platform-fastify";
import { Test, type TestingModule } from "@nestjs/testing";
import { createModelViewFixture } from "@test/fixtures/engine.fixture";
import { createPlatformConfigFixture } from "@test/fixtures/platform.fixture";
import {
  TestCaller,
  TestHttpMethod,
  TestRoute,
  TestTempRoot,
} from "@test/fixtures/test.constants";
import type { LightMyRequestResponse } from "fastify";

/** Authorization header matching the fixture API key. */
const AuthHeader = { authorization: TestCaller.bearerHeader } as const;

/** Runtime placeholder: the stubbed bridge never reaches the Effect runtime. */
const UnusedRuntime = {
  dispose: (): Promise<void> => Promise.resolve(),
} as unknown as AppRuntime;

/** Behaviour a stubbed transport bridge performs when a handler runs an Effect. */
type RunHandler = () => unknown;

/**
 * Bridge that scripts every Effect a request runs, the guard's included.
 *
 * The application behaviour is covered by the Effect-level suites; what this
 * file exercises is the transport: the body parser, the guard and the routes.
 */
class HttpEffectStub {
  readonly #run: RunHandler;

  /**
   * Creates a bridge returning one scripted outcome.
   *
   * @param {RunHandler} run - Value producer, or thrower for failure paths.
   */
  constructor(run: RunHandler) {
    this.#run = run;
  }

  /**
   * Produces the scripted outcome for one Effect execution.
   *
   * @returns {Promise<unknown>} Scripted value, or a rejection on failure.
   */
  run(): Promise<unknown> {
    return Promise.resolve(this.#run());
  }
}

/**
 * Rejects every Effect as an unauthorized request, as the guard would.
 *
 * @returns {never} Always throws the mapped public exception.
 */
const rejectAsUnauthorized = (): never => {
  throw mapPlatformErrorToHttp(
    new UnauthorizedError({ message: "unauthenticated" }),
  );
};

/**
 * Boots the image and model routes over a scripted Effect bridge.
 *
 * @param {RunHandler} run - Outcome produced by every Effect the request runs.
 * @returns {Promise<NestFastifyApplication>} Initialized Fastify application.
 */
const createUploadApp = async (
  run: RunHandler,
): Promise<NestFastifyApplication> => {
  const config: PlatformConfig = createPlatformConfigFixture(
    `${TestTempRoot}/upload`,
  );
  const moduleRef: TestingModule = await Test.createTestingModule({
    imports: [CoreModule.register(UnusedRuntime), ImagesModule, ModelsModule],
  })
    .overrideProvider(HttpEffectService)
    .useValue(new HttpEffectStub(run))
    .compile();
  const adapter: FastifyAdapter = new FastifyAdapter({ logger: false });
  registerImageParser(adapter, config);
  const app: NestFastifyApplication =
    moduleRef.createNestApplication<NestFastifyApplication>(adapter);
  await app.init();
  await app.getHttpAdapter().getInstance().ready();
  return app;
};

/** Stored upload the scripted bridge answers with. */
const StoredImage: InputImageResponse = {
  createdAt: "2026-08-16T09:11:58.004Z",
  height: 512,
  id: "img_stored",
  mimeType: OutputMimeType.png,
  sha256: "sha",
  sizeBytes: 24,
  width: 512,
};

describe("image upload transport", (): void => {
  test("reads a raw image body and answers with the stored upload", async (): Promise<void> => {
    const app: NestFastifyApplication = await createUploadApp(
      (): unknown => StoredImage,
    );
    const response: LightMyRequestResponse = await app.inject({
      headers: { ...AuthHeader, "content-type": OutputMimeType.png },
      method: TestHttpMethod.post,
      payload: Buffer.from([0x89, 0x50, 0x4e, 0x47]),
      url: TestRoute.imageCollection,
    });
    expect(response.statusCode).toBe(201);
    expect(response.json<InputImageResponse>()).toEqual(StoredImage);
    await app.close();
  });

  // The parser matches any image media type on purpose, so an unsupported one
  // is refused by the platform's own error body rather than a transport 415.
  test("reads a body announced as an image the platform does not accept", async (): Promise<void> => {
    const app: NestFastifyApplication = await createUploadApp(
      (): unknown => StoredImage,
    );
    const response: LightMyRequestResponse = await app.inject({
      headers: { ...AuthHeader, "content-type": "image/gif" },
      method: TestHttpMethod.post,
      payload: Buffer.from([0x47, 0x49, 0x46]),
      url: TestRoute.imageCollection,
    });
    expect(response.statusCode).toBe(201);
    await app.close();
  });

  test("rejects an unauthenticated upload", async (): Promise<void> => {
    const app: NestFastifyApplication =
      await createUploadApp(rejectAsUnauthorized);
    const response: LightMyRequestResponse = await app.inject({
      headers: { "content-type": OutputMimeType.png },
      method: TestHttpMethod.post,
      payload: Buffer.from([0x89, 0x50]),
      url: TestRoute.imageCollection,
    });
    expect(response.statusCode).toBe(401);
    await app.close();
  });
});

describe("model catalog transport", (): void => {
  test("serves the catalog to an authenticated caller", async (): Promise<void> => {
    const catalog: readonly ModelView[] = [createModelViewFixture()];
    const app: NestFastifyApplication = await createUploadApp(
      (): unknown => catalog,
    );
    const response: LightMyRequestResponse = await app.inject({
      headers: AuthHeader,
      method: TestHttpMethod.get,
      url: TestRoute.modelCollection,
    });
    expect(response.statusCode).toBe(200);
    expect(response.json<readonly ModelView[]>()).toEqual(catalog);
    await app.close();
  });

  test("rejects an unauthenticated catalog read", async (): Promise<void> => {
    const app: NestFastifyApplication =
      await createUploadApp(rejectAsUnauthorized);
    const response: LightMyRequestResponse = await app.inject({
      method: TestHttpMethod.get,
      url: TestRoute.modelCollection,
    });
    expect(response.statusCode).toBe(401);
    await app.close();
  });
});
