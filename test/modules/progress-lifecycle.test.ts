import { afterEach, expect, test } from "bun:test";
import type { PlatformConfig } from "@app/core/config/config.types";
import { DatabaseError } from "@app/core/errors/error.types";
import { createAppRuntime } from "@app/core/runtime/runtime.factory";
import type { AppRuntime } from "@app/core/runtime/runtime.types";
import type { DatabaseServiceShape } from "@app/infrastructure/database/database.types";
import {
  createJobRepository,
  JobRepository,
} from "@app/infrastructure/database/repository/jobs/job-repository.service";
import type { Job } from "@app/modules/jobs/job.types";
import {
  OpenSocketState,
  ProgressCloseCode,
  ProgressCloseReason,
  ProgressDrain,
} from "@app/modules/jobs/progress/progress.constants";
import {
  followJob,
  type ProgressSocket,
} from "@app/modules/jobs/progress/progress.socket";
import {
  trackInFlightRequests,
  type WaitForIdleHttp,
} from "@app/modules/jobs/progress/progress-shutdown.helpers";
import { HttpStatus } from "@nestjs/common";
import {
  createPlatformConfigFixture,
  createTestDatabase,
  TestCallback,
} from "@test/fixtures/platform.fixture";
import { TestTempRoot } from "@test/fixtures/test.constants";
import { Effect, Layer, type Option } from "effect";
import fastify, {
  type FastifyInstance,
  type LightMyRequestResponse,
} from "fastify";

/** Local identifiers and timing for the progress lifecycle cases. */
const Fixture = {
  blockedReply: "finished",
  blockedRoute: "/blocked",
  databaseFailure: "test database read failed",
  deadlineSlackMs: 2000,
  first: 0,
  id: "progress-read-failure",
  pathSeparator: "/",
  timerDriftMs: 100,
} as const;

/** Close frame observed by the simulated subscriber. */
interface SocketClose {
  readonly code: number;
  readonly reason: string;
}

/**
 * Releases one test resource.
 * @return {Promise<void>} The resource has been released.
 */
type CloseResource = () => Promise<void>;

/** Resources to close after each lifecycle case. */
const cleanup: CloseResource[] = [];

afterEach(async (): Promise<void> => {
  for (const close of cleanup.splice(Fixture.first)) {
    await close();
  }
});

test("asks subscribers to retry when the durable job cannot be read", async (): Promise<void> => {
  const database: DatabaseServiceShape = createTestDatabase();
  const config: PlatformConfig = createPlatformConfigFixture(
    [TestTempRoot, Fixture.id, crypto.randomUUID()].join(Fixture.pathSeparator),
  );
  const repository: JobRepository = JobRepository.make({
    ...createJobRepository(database.database, TestCallback.publicBaseUrl),
    /**
     * Simulates an unavailable database read for the subscribed job.
     * @return {Effect.Effect<Option.Option<Job>, DatabaseError>} Read failure.
     */
    getById: (): Effect.Effect<Option.Option<Job>, DatabaseError> =>
      Effect.fail(new DatabaseError({ message: Fixture.databaseFailure })),
  });
  const runtime: AppRuntime = createAppRuntime(config, {
    jobRepository: Layer.succeed(JobRepository, repository),
  });
  cleanup.push(async (): Promise<void> => {
    await runtime.dispose();
    database.client.close();
  });
  const closed: PromiseWithResolvers<SocketClose> =
    Promise.withResolvers<SocketClose>();
  const transmitted: string[] = [];
  const socket: ProgressSocket = {
    /**
     * Records the close frame for the assertion.
     * @param {number} code - Close status.
     * @param {string} reason - Close explanation.
     * @return {void} Reports socket closure.
     */
    close: (code: number, reason: string): void =>
      closed.resolve({ code, reason }),
    /**
     * Accepts the finalizer installed on a real WebSocket.
     * @return {void} The runtime owns cleanup in this fixture.
     */
    once: (): void => undefined,
    readyState: OpenSocketState,
    /**
     * Records a frame sent to this subscriber.
     * @param {string} data - Serialized progress frame.
     * @return {void} Stores the transmitted frame.
     */
    send: (data: string): void => {
      transmitted.push(data);
    },
  };
  followJob(socket, Fixture.id, runtime);
  expect(await closed.promise).toEqual({
    code: ProgressCloseCode.retry,
    reason: ProgressCloseReason.unavailable,
  });
  expect(transmitted).toEqual([]);
});

test(
  "stops waiting for an HTTP request at the shutdown deadline",
  async (): Promise<void> => {
    const instance: FastifyInstance = fastify();
    /**
     * Waits for active requests until the deadline.
     * @return {Promise<void>} Deadline or completed requests.
     */
    const drain: WaitForIdleHttp = trackInFlightRequests(instance);
    const arrived: PromiseWithResolvers<void> = Promise.withResolvers<void>();
    const release: PromiseWithResolvers<void> = Promise.withResolvers<void>();
    cleanup.push((): Promise<void> => {
      release.resolve();
      return instance.close();
    });
    /**
     * Holds a request open until the test releases it.
     * @return {Promise<string>} Successful response when unblocked.
     */
    const handleRequest = async (): Promise<string> => {
      arrived.resolve();
      await release.promise;
      return Fixture.blockedReply;
    };
    instance.get(Fixture.blockedRoute, handleRequest);
    const pending: Promise<LightMyRequestResponse> = instance
      .inject({ url: Fixture.blockedRoute })
      .then(
        (response: LightMyRequestResponse): LightMyRequestResponse => response,
      );
    await arrived.promise;
    const started: number = performance.now();
    await drain();
    expect(performance.now() - started).toBeGreaterThanOrEqual(
      ProgressDrain.timeoutMs - Fixture.timerDriftMs,
    );
    release.resolve();
    expect((await pending).statusCode).toBe(HttpStatus.OK);
  },
  ProgressDrain.timeoutMs + Fixture.deadlineSlackMs,
);
