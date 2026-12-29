import { afterEach, describe, expect, test } from "bun:test";
import { ModelFeature } from "@app/core/config/config.constants";
import {
  HttpCacheControl,
  HttpErrorCode,
  HttpHeader,
} from "@app/core/http/http.constants";
import type { PublicErrorResponse } from "@app/core/http/http.types";
import { JobRepository } from "@app/infrastructure/database/repository/jobs/job-repository.service";
import { ResultStorage } from "@app/infrastructure/storage/storage.service";
import type { InputImageResponse } from "@app/modules/images/image.types";
import {
  JobMode,
  JobStatus,
  OutputFormat,
  OutputMimeType,
} from "@app/modules/jobs/job.constants";
import type { JobResponse, JobResult } from "@app/modules/jobs/job.types";
import type { ModelView } from "@app/modules/models/model.types";
import type { NestFastifyApplication } from "@nestjs/platform-fastify";
import {
  type ApiApp,
  AuthHeader,
  closeApiApps,
  openApiApp,
  uploadImage,
  warmCatalog,
} from "@test/fixtures/api-app.fixture";
import {
  JobRequestFixture,
  TestIdentifier,
} from "@test/fixtures/platform.fixture";
import {
  TestControlStrength,
  TestHttpMethod,
  TestImagePayload,
  TestInstant,
  TestRoute,
} from "@test/fixtures/test.constants";
import { Effect } from "effect";
import type { LightMyRequestResponse } from "fastify";

/** Applications opened by the running test. */
const OpenApps: ApiApp[] = [];

afterEach((): Promise<void> => closeApiApps(OpenApps));

describe("public job api over the real runtime", (): void => {
  test("admits, reads and cancels one job through durable storage", async (): Promise<void> => {
    const app: NestFastifyApplication = await openApiApp(OpenApps);
    const created: LightMyRequestResponse = await app.inject({
      headers: AuthHeader,
      method: TestHttpMethod.post,
      payload: JobRequestFixture,
      url: TestRoute.jobCollection,
    });
    expect(created.statusCode).toBe(201);
    const job: JobResponse = created.json<JobResponse>();
    expect(job.status).toBe(JobStatus.queued);
    expect(job.resultUrls).toEqual([]);

    const read: LightMyRequestResponse = await app.inject({
      headers: AuthHeader,
      method: TestHttpMethod.get,
      url: `/v1/jobs/${job.id}`,
    });
    expect(read.statusCode).toBe(200);
    expect(read.json<JobResponse>().id).toBe(job.id);

    const cancelled: LightMyRequestResponse = await app.inject({
      headers: AuthHeader,
      method: TestHttpMethod.delete,
      url: `/v1/jobs/${job.id}`,
    });
    expect(cancelled.statusCode).toBe(202);
    expect(cancelled.json<JobResponse>().status).toBe(JobStatus.cancelled);

    // Cancelling again answers the same thing and cancels once. It used to be
    // a 409, which is the wrong answer to "make sure this job is not running"
    // -- and a caller retrying a request whose response it never saw is
    // exactly who asks that. A job that ended some other way is still refused.
    const again: LightMyRequestResponse = await app.inject({
      headers: AuthHeader,
      method: TestHttpMethod.delete,
      url: `/v1/jobs/${job.id}`,
    });
    expect(again.statusCode).toBe(202);
    expect(again.json<JobResponse>().status).toBe(JobStatus.cancelled);
  });

  test("admits inpainting with a named ControlNet and a LoRA", async (): Promise<void> => {
    const app: NestFastifyApplication = await openApiApp(OpenApps);
    // Warm the catalog, as the background refresh would once an engine answers.
    await warmCatalog(app);
    const init: LightMyRequestResponse = await uploadImage(app);
    const control: LightMyRequestResponse = await uploadImage(app);
    expect(init.statusCode).toBe(201);
    expect(control.statusCode).toBe(201);
    const initImage: string = init.json<InputImageResponse>().id;
    const controlImage: string = control.json<InputImageResponse>().id;
    const created: LightMyRequestResponse = await app.inject({
      headers: AuthHeader,
      method: TestHttpMethod.post,
      payload: {
        ...JobRequestFixture,
        controlNets: [
          {
            image: { imageId: controlImage },
            model: TestIdentifier.controlNet,
            strength: TestControlStrength.high,
          },
        ],
        image: { imageId: initImage },
        loras: [{ name: TestIdentifier.lora, weight: 0.8 }],
        mask: { imageId: controlImage },
        mode: JobMode.inpaint,
        strength: 0.65,
      },
      url: TestRoute.jobCollection,
    });
    expect(created.statusCode).toBe(201);
    const job: JobResponse = created.json<JobResponse>();
    expect(job.status).toBe(JobStatus.queued);
    // The durable request keeps the references, never the bytes behind them.
    expect(JSON.stringify(job.request)).toContain(initImage);
    expect(job.request.controlNets).toEqual([
      expect.objectContaining({ model: TestIdentifier.controlNet }),
    ]);
  });

  test("publishes the catalog a client composes its request against", async (): Promise<void> => {
    const app: NestFastifyApplication = await openApiApp(OpenApps);
    await warmCatalog(app);
    const response: LightMyRequestResponse = await app.inject({
      headers: AuthHeader,
      method: TestHttpMethod.get,
      url: TestRoute.modelCollection,
    });
    expect(response.statusCode).toBe(200);
    const catalog: readonly ModelView[] = response.json<readonly ModelView[]>();
    expect(catalog).toHaveLength(1);
    expect(catalog[0]?.id).toBe(TestIdentifier.model);
    // Declared by the deployment, and answered whether an engine replied or not.
    expect(catalog).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          features: expect.arrayContaining([ModelFeature.multiControlNet]),
          id: TestIdentifier.model,
        }),
      ]),
    );
    // Discovered from the engine, so present only once it has been probed.
    expect(catalog[0]?.available).toBe(true);
    expect(catalog[0]?.loras).toEqual([{ name: TestIdentifier.lora }]);
  });

  test("streams persisted results only after the job succeeds", async (): Promise<void> => {
    const app: NestFastifyApplication = await openApiApp(OpenApps);
    const missing: LightMyRequestResponse = await app.inject({
      headers: AuthHeader,
      method: TestHttpMethod.get,
      url: "/v1/jobs/does-not-exist",
    });
    expect(missing.statusCode).toBe(404);
    expect(missing.json<PublicErrorResponse>().code).toBe(
      HttpErrorCode.jobNotFound,
    );

    const created: LightMyRequestResponse = await app.inject({
      headers: AuthHeader,
      method: TestHttpMethod.post,
      payload: JobRequestFixture,
      url: TestRoute.jobCollection,
    });
    const job: JobResponse = created.json<JobResponse>();
    const url: string = `/v1/jobs/${job.id}/results/0`;
    // The job is still queued, so its results must not be readable yet.
    const result: LightMyRequestResponse = await app.inject({
      headers: AuthHeader,
      method: TestHttpMethod.get,
      url,
    });
    expect(result.statusCode).toBe(404);

    const entry: ApiApp | undefined = OpenApps.at(0);
    if (!entry) throw new Error("no application is open");
    const stored: JobResult = await entry.harness.runtime.runPromise(
      Effect.gen(function* publishFixtureResult() {
        const repository: JobRepository = yield* JobRepository;
        const storage: ResultStorage = yield* ResultStorage;
        yield* repository.claim(job.id, TestInstant.farFuture, 1);
        const metadata: JobResult = yield* storage.writeBase64(
          job.id,
          0,
          OutputFormat.png,
          TestImagePayload.short,
        );
        yield* repository.saveResults([metadata]);
        yield* repository.transition({
          changes: {},
          from: JobStatus.running,
          id: job.id,
          to: JobStatus.succeeded,
        });
        return metadata;
      }),
    );
    const published: LightMyRequestResponse = await app.inject({
      headers: AuthHeader,
      method: TestHttpMethod.get,
      url,
    });
    expect(published.statusCode).toBe(200);
    expect(published.rawPayload.toString("base64")).toBe(
      TestImagePayload.short,
    );
    expect(published.headers[HttpHeader.contentType]).toBe(OutputMimeType.png);
    expect(published.headers[HttpHeader.contentLength]).toBe(
      String(stored.sizeBytes),
    );
    expect(published.headers[HttpHeader.cacheControl]).toBe(
      HttpCacheControl.result,
    );
    expect(published.headers[HttpHeader.etag]).toBe(`"${stored.sha256}"`);
  });

  test("replays a retried submission and refuses a reused key", async (): Promise<void> => {
    const app: NestFastifyApplication = await openApiApp(OpenApps);
    const headers: Record<string, string> = {
      ...AuthHeader,
      "idempotency-key": "e2e-retry-key",
    };

    const first: LightMyRequestResponse = await app.inject({
      headers,
      method: TestHttpMethod.post,
      payload: JobRequestFixture,
      url: TestRoute.jobCollection,
    });
    const retried: LightMyRequestResponse = await app.inject({
      headers,
      method: TestHttpMethod.post,
      payload: JobRequestFixture,
      url: TestRoute.jobCollection,
    });

    // The retry is answered with the first job rather than queuing a second.
    expect(first.statusCode).toBe(201);
    expect(retried.json<JobResponse>().id).toBe(first.json<JobResponse>().id);

    // The same key on materially different work is a conflict: whichever of
    // the two the server picked would be wrong for the other one.
    const clash: LightMyRequestResponse = await app.inject({
      headers,
      method: TestHttpMethod.post,
      payload: { ...JobRequestFixture, prompt: "a different image entirely" },
      url: TestRoute.jobCollection,
    });
    expect(clash.statusCode).toBe(409);
    expect(clash.json<PublicErrorResponse>().code).toBe(
      HttpErrorCode.idempotencyConflict,
    );
  });
});
