import { CoreModule } from "@app/core/core.module";
import { HealthModule } from "@app/modules/health/health.module";
import { registerImageParser } from "@app/modules/images/image.parser";
import { ImagesModule } from "@app/modules/images/images.module";
import { OutputMimeType } from "@app/modules/jobs/job.constants";
import { JobsModule } from "@app/modules/jobs/jobs.module";
import { registerProgressSocket } from "@app/modules/jobs/progress/progress.socket";
import { ModelsModule } from "@app/modules/models/models.module";
import {
  FastifyAdapter,
  type NestFastifyApplication,
} from "@nestjs/platform-fastify";
import { Test, type TestingModule } from "@nestjs/testing";
import {
  createRuntimeHarness,
  type RuntimeHarness,
} from "@test/fixtures/app-runtime.fixture";
import {
  TestCaller,
  TestHttpMethod,
  TestRoute,
} from "@test/fixtures/test.constants";
import type { LightMyRequestResponse } from "fastify";

/** One booted application and the runtime it was built over. */
interface ApiApp {
  readonly app: NestFastifyApplication;
  readonly harness: RuntimeHarness;
}

/** Authorization header matching the fixture API key. */
const AuthHeader = { authorization: TestCaller.bearerHeader } as const;

/** Wire values used by the real HTTP fixture. */
const ApiFixture = {
  admissionHook: "preHandler",
  pngHeaderSize: 24,
} as const;

/**
 * Gates an admitted fixture upload before its handler runs.
 * @return {Promise<void>} Releases the awaiting handler.
 */
type UploadGate = () => Promise<void>;

/**
 * Boots every public route over one real application runtime.
 *
 * The image parser is registered on the adapter exactly as `main.ts` does, so
 * the upload route reads raw bytes here for the same reason it does in
 * production rather than because the test arranged it.
 *
 * @param {ApiApp[]} opened - Mutable list the caller closes afterwards.
 * @param {Parameters<typeof createRuntimeHarness>[0]} options - Runtime options.
 * @param {UploadGate | undefined} onUpload - Gates the upload handler.
 * @returns {Promise<NestFastifyApplication>} Initialized application.
 */
const openApiApp = async (
  opened: ApiApp[],
  options: Parameters<typeof createRuntimeHarness>[0] = {},
  onUpload?: UploadGate,
): Promise<NestFastifyApplication> => {
  const harness: RuntimeHarness = createRuntimeHarness(options);
  const moduleRef: TestingModule = await Test.createTestingModule({
    imports: [
      CoreModule.register(harness.runtime),
      HealthModule,
      ImagesModule,
      JobsModule,
      ModelsModule,
    ],
  }).compile();
  const adapter: FastifyAdapter = new FastifyAdapter({ logger: false });
  registerImageParser(adapter, harness.config);
  // Registered here for the same reason as the parser: `main.ts` does it in
  // this position, and the position is what makes it work. The route only
  // upgrades because it is registered after the plugin that teaches Fastify
  // what `websocket: true` means, and the shutdown hooks only see every
  // request because they go on before any route exists.
  registerProgressSocket(adapter, harness.runtime);
  if (onUpload) {
    adapter
      .getInstance()
      .addHook(ApiFixture.admissionHook, (request) =>
        request.url === TestRoute.imageCollection
          ? onUpload()
          : Promise.resolve(),
      );
  }
  const app: NestFastifyApplication =
    moduleRef.createNestApplication<NestFastifyApplication>(adapter);
  await app.init();
  await app.getHttpAdapter().getInstance().ready();
  opened.push({ app, harness });
  return app;
};

/**
 * Closes and disposes every tracked application.
 *
 * Each entry owns its runtime, so entries are released concurrently; only the
 * two steps within one entry are ordered, the application being closed before
 * the runtime it was built over goes away.
 *
 * @param {ApiApp[]} opened - Applications opened by the running test.
 * @returns {Promise<void>} Resolves once every runtime is released.
 */
const closeApiApps = async (opened: ApiApp[]): Promise<void> => {
  await Promise.all(
    opened.splice(0).map(async (entry: ApiApp): Promise<void> => {
      await entry.app.close();
      await entry.harness.dispose();
    }),
  );
};

/**
 * Probes readiness, which is what warms the catalog from a reachable engine.
 *
 * @param {NestFastifyApplication} app - Booted application.
 * @returns {Promise<LightMyRequestResponse>} Readiness response.
 */
const warmCatalog = (
  app: NestFastifyApplication,
): Promise<LightMyRequestResponse> =>
  app.inject({
    headers: AuthHeader,
    method: TestHttpMethod.get,
    url: TestRoute.healthReady,
  });

/**
 * Builds a PNG header accepted by the image upload route.
 * @return {Uint8Array<ArrayBuffer>} Local upload fixture.
 */
const createFixturePng = (): Uint8Array<ArrayBuffer> => {
  const png: Uint8Array<ArrayBuffer> = new Uint8Array(ApiFixture.pngHeaderSize);
  png.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], 0);
  const view: DataView = new DataView(png.buffer);
  view.setUint32(16, 512);
  view.setUint32(20, 512);
  return png;
};

/**
 * Uploads one header-only PNG through the real upload route.
 *
 * @param {NestFastifyApplication} app - Booted application.
 * @returns {Promise<LightMyRequestResponse>} Upload response.
 */
const uploadImage = (
  app: NestFastifyApplication,
): Promise<LightMyRequestResponse> =>
  app.inject({
    headers: { ...AuthHeader, "content-type": OutputMimeType.png },
    method: TestHttpMethod.post,
    payload: Buffer.from(createFixturePng()),
    url: TestRoute.imageCollection,
  });

/**
 * Opens a real listener, which `inject` deliberately does not.
 *
 * A WebSocket upgrade cannot be injected: light-my-request answers a request
 * without a socket underneath it, and the upgrade is the whole thing under
 * test. So the socket suites are the only ones that bind a port.
 *
 * @param {NestFastifyApplication} app - Initialized application.
 * @returns {Promise<string>} Base URL the listener answers on.
 */
const listenApiApp = async (app: NestFastifyApplication): Promise<string> => {
  await app.listen(0, "127.0.0.1");
  return app.getUrl();
};

export type { ApiApp };
export {
  AuthHeader,
  closeApiApps,
  createFixturePng,
  listenApiApp,
  openApiApp,
  uploadImage,
  warmCatalog,
};
