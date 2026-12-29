import { afterEach, describe, expect, test } from "bun:test";
import { HttpHeader } from "@app/core/http/http.constants";
import { JobRepository } from "@app/infrastructure/database/repository/jobs/job-repository.service";
import { JobStatus, OutputMimeType } from "@app/modules/jobs/job.constants";
import type { JobRepositoryShape } from "@app/modules/jobs/job.interface";
import type { Job, JobResponse } from "@app/modules/jobs/job.types";
import {
  ProgressCloseCode,
  ProgressDrain,
  ProgressEventType,
} from "@app/modules/jobs/progress/progress.constants";
import type { ProgressFrame } from "@app/modules/jobs/progress/progress.types";
import { HttpStatus } from "@nestjs/common";
import {
  type ApiApp,
  AuthHeader,
  closeApiApps,
  createFixturePng,
  listenApiApp,
  openApiApp,
} from "@test/fixtures/api-app.fixture";
import { JobRequestFixture } from "@test/fixtures/platform.fixture";
import {
  NoCloseCode,
  type ProgressSubscription,
  SlowSocketPollMs,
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

/** Time for the listener and runtime to close after draining HTTP requests. */
const ShutdownTest = { marginMs: 2000 } as const;

/** Deadline shared by explicit and automatic fixture shutdown. */
const ShutdownTestTimeoutMs: number =
  ProgressDrain.timeoutMs + ProgressDrain.flushMs + ShutdownTest.marginMs;

afterEach((): Promise<void> => closeApiApps(OpenApps), {
  timeout: ShutdownTestTimeoutMs,
});

/**
 * Boots one application on a real port.
 *
 * @param {Parameters<typeof openApiApp>[1]} options - Runtime options.
 * @returns {Promise<string>} Base URL the listener answers on.
 */
const openListeningApp = async (
  options?: Parameters<typeof openApiApp>[1],
): Promise<string> => listenApiApp(await openApiApp(OpenApps, options));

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
    const baseUrl: string = await openListeningApp({
      pollIntervalMs: SlowSocketPollMs,
    });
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

  test(
    "shutting down after a socket still lets a request finish",
    async (): Promise<void> => {
      // Releasing an upgraded connection means releasing every connection, so
      // shutdown waits for the ordinary ones first. Without that wait the price
      // of anyone having opened a progress socket would be that every request
      // in flight at deploy time is reset.
      const arrived: PromiseWithResolvers<void> = Promise.withResolvers<void>();
      const release: PromiseWithResolvers<void> = Promise.withResolvers<void>();
      const baseUrl: string = await listenApiApp(
        await openApiApp(OpenApps, {}, (): Promise<void> => {
          arrived.resolve();
          return release.promise;
        }),
      );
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
      const upload: Promise<Response> = fetch(
        `${baseUrl}${TestRoute.imageCollection}`,
        {
          body: createFixturePng(),
          headers: {
            ...AuthHeader,
            [HttpHeader.contentType]: OutputMimeType.png,
          },
          method: TestHttpMethod.post,
        },
      );
      await arrived.promise;
      const closed: Promise<void> = closeApiApps(OpenApps);
      release.resolve();
      expect((await upload).status).toBe(HttpStatus.CREATED);
      await closed;
    },
    ShutdownTestTimeoutMs,
  );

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
    expect(await subscription.closed).toBe(ProgressCloseCode.normal);
  });
});
