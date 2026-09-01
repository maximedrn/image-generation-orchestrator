import { afterEach, describe, expect, test } from "bun:test";
import { HttpHeader } from "@app/core/http/http.constants";
import { JobRepository } from "@app/infrastructure/database/repository/job-repository.service";
import { JobStatus, OutputMimeType } from "@app/modules/jobs/job.constants";
import type { JobRepositoryShape } from "@app/modules/jobs/job.interface";
import type { Job, JobResponse } from "@app/modules/jobs/job.types";
import {
  ProgressCloseCode,
  ProgressEventType,
} from "@app/modules/jobs/progress/progress.constants";
import type { ProgressFrame } from "@app/modules/jobs/progress/progress.types";
import type { NestFastifyApplication } from "@nestjs/platform-fastify";
import {
  type ApiApp,
  AuthHeader,
  closeApiApps,
  listenApiApp,
  openApiApp,
} from "@test/fixtures/api-app.fixture";
import { JobRequestFixture } from "@test/fixtures/platform.fixture";
import {
  NoCloseCode,
  type ProgressSubscription,
  subscribeToProgress,
} from "@test/fixtures/progress-socket.fixture";
import {
  TestAuthorization,
  TestHttpMethod,
  TestInstant,
  TestRoute,
} from "@test/fixtures/test.constants";
import { Effect, Predicate } from "effect";
import type { LightMyRequestResponse } from "fastify";

/** Applications opened by the running test. */
const OpenApps: ApiApp[] = [];

/** Running-job ceiling wide enough that a manual claim is never refused. */
const AmpleCapacity: number = 4;

afterEach((): Promise<void> => closeApiApps(OpenApps));

/**
 * Streams a valid PNG header slowly enough to still be arriving later.
 *
 * The upload route buffers the whole body, so a body that has not finished
 * arriving is a request the server is still answering -- which is what the
 * shutdown drain has to wait for.
 *
 * @returns {ReadableStream<Uint8Array>} Header bytes, in two delayed parts.
 */
const slowPngBody = (): ReadableStream<Uint8Array> => {
  const png: Uint8Array = new Uint8Array(24);
  png.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], 0);
  const view: DataView = new DataView(png.buffer);
  view.setUint32(16, 512);
  view.setUint32(20, 512);
  return new ReadableStream<Uint8Array>({
    async start(
      controller: ReadableStreamDefaultController<Uint8Array>,
    ): Promise<void> {
      controller.enqueue(png.slice(0, 8));
      await Bun.sleep(250);
      controller.enqueue(png.slice(8));
      controller.close();
    },
  });
};

/**
 * Boots one application on a real port.
 *
 * @returns {Promise<string>} Base URL the listener answers on.
 */
const openListeningApp = async (): Promise<string> => {
  const app: NestFastifyApplication = await openApiApp(OpenApps);
  return listenApiApp(app);
};

/**
 * Reaches the repository inside the application's own runtime.
 *
 * @param {number} index - Position of the application in the open list.
 * @returns {Promise<JobRepositoryShape>} Repository the routes also use.
 */
const repositoryOf = (index: number): Promise<JobRepositoryShape> => {
  const entry: ApiApp | undefined = OpenApps[index];
  if (Predicate.isUndefined(entry)) throw new Error("no application is open");
  return entry.harness.runtime.runPromise(
    JobRepository.pipe(
      Effect.map(
        (repository: JobRepositoryShape): JobRepositoryShape => repository,
      ),
    ),
  );
};

/**
 * Admits one job through the public route, as a caller would.
 *
 * @param {number} index - Position of the application in the open list.
 * @returns {Promise<string>} Identifier of the admitted job.
 */
const admitJob = async (index: number): Promise<string> => {
  const entry: ApiApp | undefined = OpenApps[index];
  if (Predicate.isUndefined(entry)) throw new Error("no application is open");
  const created: LightMyRequestResponse = await entry.app.inject({
    headers: AuthHeader,
    method: TestHttpMethod.post,
    payload: JobRequestFixture,
    url: TestRoute.jobCollection,
  });
  return created.json<JobResponse>().id;
};

describe("job progress over a websocket", (): void => {
  test("upgrades, and replays the current state on connect", async (): Promise<void> => {
    const baseUrl: string = await openListeningApp();
    const jobId: string = await admitJob(0);
    const repository: JobRepositoryShape = await repositoryOf(0);
    await Effect.runPromise(
      repository.claim(jobId, TestInstant.farFuture, AmpleCapacity),
    );
    const subscription: ProgressSubscription = subscribeToProgress(
      baseUrl,
      jobId,
      AuthHeader.authorization,
    );
    // Connecting is a snapshot, not a subscription to what happens next: the
    // claim happened before anyone was listening and is still reported.
    const frame: ProgressFrame = await subscription.waitFor(
      (candidate: ProgressFrame): boolean =>
        candidate.type === ProgressEventType.started,
    );
    expect(frame.jobId).toBe(jobId);
    expect(frame.sequence).toBe(1);
    expect(frame.completed).toBeUndefined();
    subscription.stop();
  });

  test("reports sampling as the row advances", async (): Promise<void> => {
    const baseUrl: string = await openListeningApp();
    const jobId: string = await admitJob(0);
    const repository: JobRepositoryShape = await repositoryOf(0);
    await Effect.runPromise(
      repository.claim(jobId, TestInstant.farFuture, AmpleCapacity),
    );
    const subscription: ProgressSubscription = subscribeToProgress(
      baseUrl,
      jobId,
      AuthHeader.authorization,
    );
    await subscription.waitFor(
      (candidate: ProgressFrame): boolean =>
        candidate.type === ProgressEventType.started,
    );
    await Effect.runPromise(
      repository.recordProgress(jobId, { completed: 9, total: 30 }),
    );
    const frame: ProgressFrame = await subscription.waitFor(
      (candidate: ProgressFrame): boolean =>
        candidate.type === ProgressEventType.progress,
    );
    expect(frame.completed).toBe(9);
    expect(frame.total).toBe(30);
    expect(frame.sequence).toBeGreaterThan(1);
    subscription.stop();
  });

  test("sends the terminal frame and then closes", async (): Promise<void> => {
    const baseUrl: string = await openListeningApp();
    const jobId: string = await admitJob(0);
    const repository: JobRepositoryShape = await repositoryOf(0);
    await Effect.runPromise(
      repository.claim(jobId, TestInstant.farFuture, AmpleCapacity),
    );
    const subscription: ProgressSubscription = subscribeToProgress(
      baseUrl,
      jobId,
      AuthHeader.authorization,
    );
    await subscription.waitFor(
      (candidate: ProgressFrame): boolean =>
        candidate.type === ProgressEventType.started,
    );
    await Effect.runPromise(
      repository.transition({
        changes: {},
        from: JobStatus.running,
        id: jobId,
        to: JobStatus.succeeded,
      }),
    );
    await subscription.waitFor(
      (candidate: ProgressFrame): boolean =>
        candidate.type === ProgressEventType.succeeded,
    );
    // The platform hangs up rather than leaving a socket open on a job that
    // can never say anything again.
    expect(await subscription.closed).toBe(ProgressCloseCode.normal);
  });

  test("stays silent for a job nothing has happened to", async (): Promise<void> => {
    const baseUrl: string = await openListeningApp();
    const jobId: string = await admitJob(0);
    const subscription: ProgressSubscription = subscribeToProgress(
      baseUrl,
      jobId,
      AuthHeader.authorization,
    );
    // A queued job sits at the sequence a subscriber starts from, so every
    // frame it could produce is one the subscriber is required to discard.
    await Bun.sleep(120);
    expect(subscription.frames).toEqual([]);
    subscription.stop();
  });

  test("closes on a job that does not exist", async (): Promise<void> => {
    const baseUrl: string = await openListeningApp();
    const subscription: ProgressSubscription = subscribeToProgress(
      baseUrl,
      "no-such-job",
      AuthHeader.authorization,
    );
    expect(await subscription.closed).toBe(ProgressCloseCode.policy);
    expect(subscription.frames).toEqual([]);
  });

  test("refuses the upgrade without the credential", async (): Promise<void> => {
    const baseUrl: string = await openListeningApp();
    const jobId: string = await admitJob(0);
    const subscription: ProgressSubscription = subscribeToProgress(
      baseUrl,
      jobId,
    );
    // Refused before the upgrade, so the caller is told by HTTP rather than
    // handed a socket that closes on them. A job's progress was readable by
    // anyone who knew its identifier until this was checked here.
    expect(await subscription.closed).toBe(NoCloseCode);
    expect(subscription.frames).toEqual([]);
  });

  test("refuses the upgrade on a credential that is not the one", async (): Promise<void> => {
    const baseUrl: string = await openListeningApp();
    const jobId: string = await admitJob(0);
    const subscription: ProgressSubscription = subscribeToProgress(
      baseUrl,
      jobId,
      TestAuthorization.bearerWrongSecret,
    );
    expect(await subscription.closed).toBe(NoCloseCode);
  });

  test("the ordinary routes still answer while a socket is open", async (): Promise<void> => {
    const baseUrl: string = await openListeningApp();
    const jobId: string = await admitJob(0);
    const repository: JobRepositoryShape = await repositoryOf(0);
    await Effect.runPromise(
      repository.claim(jobId, TestInstant.farFuture, AmpleCapacity),
    );
    const subscription: ProgressSubscription = subscribeToProgress(
      baseUrl,
      jobId,
      AuthHeader.authorization,
    );
    await subscription.waitFor(
      (candidate: ProgressFrame): boolean =>
        candidate.type === ProgressEventType.started,
    );
    const read: Response = await fetch(`${baseUrl}/v1/jobs/${jobId}`, {
      headers: AuthHeader,
    });
    expect(read.status).toBe(200);
    subscription.stop();
  });

  test("shutting down after a socket still lets a request finish", async (): Promise<void> => {
    // Releasing an upgraded connection means releasing every connection, so
    // shutdown waits for the ordinary ones first. Without that wait the price
    // of anyone having opened a progress socket would be that every request
    // in flight at deploy time is reset.
    const baseUrl: string = await openListeningApp();
    const jobId: string = await admitJob(0);
    const repository: JobRepositoryShape = await repositoryOf(0);
    await Effect.runPromise(
      repository.claim(jobId, TestInstant.farFuture, AmpleCapacity),
    );
    const subscription: ProgressSubscription = subscribeToProgress(
      baseUrl,
      jobId,
      AuthHeader.authorization,
    );
    await subscription.waitFor(
      (candidate: ProgressFrame): boolean =>
        candidate.type === ProgressEventType.started,
    );
    // A real route held open by a body that arrives in two parts, so the
    // request is genuinely mid-flight rather than merely queued.
    const upload: Promise<Response> = fetch(
      `${baseUrl}${TestRoute.imageCollection}`,
      {
        body: slowPngBody(),
        duplex: "half",
        headers: {
          ...AuthHeader,
          [HttpHeader.contentType]: OutputMimeType.png,
        },
        method: TestHttpMethod.post,
      } as RequestInit,
    );
    await Bun.sleep(60);
    const entry: ApiApp | undefined = OpenApps[0];
    if (Predicate.isUndefined(entry)) throw new Error("no application is open");
    await entry.app.close();
    const answered: Response = await upload;
    expect(answered.status).toBe(201);
  });

  test("what it reports is what the row says, not what it inferred", async (): Promise<void> => {
    // The socket reads the durable row rather than being pushed to, which is
    // what makes the snapshot and the stream one code path. This pins the
    // consequence: a frame can never describe a state the database is not in.
    const baseUrl: string = await openListeningApp();
    const jobId: string = await admitJob(0);
    const repository: JobRepositoryShape = await repositoryOf(0);
    await Effect.runPromise(
      repository.claim(jobId, TestInstant.farFuture, AmpleCapacity),
    );
    const subscription: ProgressSubscription = subscribeToProgress(
      baseUrl,
      jobId,
      AuthHeader.authorization,
    );
    await subscription.waitFor(
      (candidate: ProgressFrame): boolean =>
        candidate.type === ProgressEventType.started,
    );
    await Effect.runPromise(
      repository.transition({
        changes: {},
        from: JobStatus.running,
        id: jobId,
        to: JobStatus.succeeded,
      }),
    );
    await subscription.waitFor(
      (candidate: ProgressFrame): boolean =>
        candidate.type === ProgressEventType.succeeded,
    );
    const settled: Job | undefined = await Effect.runPromise(
      repository
        .getById(jobId)
        .pipe(
          Effect.map((found): Job | undefined =>
            found._tag === "Some" ? found.value : undefined,
          ),
        ),
    );
    expect(settled?.status).toBe(JobStatus.succeeded);
  });
});
