import { afterEach, describe, expect, test } from "bun:test";
import type { CallbacksConfig } from "@app/core/config/config.types";
import { DatabaseError } from "@app/core/errors/error.types";
import type { CallbackRow } from "@app/infrastructure/database/database.schema";
import { callbackDeliveries } from "@app/infrastructure/database/database.schema";
import type { DatabaseServiceShape } from "@app/infrastructure/database/database.types";
import { createCallbackRepository } from "@app/infrastructure/database/repository/callback-repository.service";
import { createJobRepository } from "@app/infrastructure/database/repository/job-repository.service";
import {
  DeliverySignature,
  DeliveryState,
} from "@app/infrastructure/notifier/notifier.constants";
import type { CallbackRepositoryShape } from "@app/infrastructure/notifier/notifier.interface";
import {
  createNotifier,
  drainOnce,
  safeDrainOnce,
} from "@app/infrastructure/notifier/notifier.service";
import type { CallbackDelivery } from "@app/infrastructure/notifier/notifier.types";
import { JobStatus } from "@app/modules/jobs/job.constants";
import type { JobRepositoryShape } from "@app/modules/jobs/job.interface";
import type { Job } from "@app/modules/jobs/job.types";
import { FetchHttpClient, HttpClient } from "@effect/platform";
import {
  createJobFixture,
  createTestDatabase,
  TestCallback,
} from "@test/fixtures/platform.fixture";
import { Effect, Exit } from "effect";

/** Open in-memory databases requiring test cleanup. */
const Databases: DatabaseServiceShape[] = [];

/** Stub receivers requiring test cleanup. */
const Servers: Bun.Server<undefined>[] = [];

/** Queue capacity ample enough that admission never refuses. */
const AmpleCapacity: number = 10;

/** One delivery row. */
const OneRow: number = 1;

/** One recorded request at the receiver. */
const OneRequest: number = 1;

/** What the receiver recorded about one delivery it was sent. */
interface Received {
  readonly body: string;
  readonly keyId: string;
  readonly verified: boolean;
}

/**
 * Starts a receiver that answers a fixed status and records what it verified.
 *
 * The verification is spelled out here rather than by calling the sender's own
 * signing helper, so what this test proves is that the sender satisfies an
 * independently stated rule rather than that it agrees with itself.
 *
 * @param {number} status - Status every request is answered with.
 * @param {Received[]} log - Where each request is recorded.
 * @returns {Bun.Server<undefined>} Listening receiver.
 */
const startReceiver = (
  status: number,
  log: Received[],
): Bun.Server<undefined> => {
  const server: Bun.Server<undefined> = Bun.serve({
    fetch: async (request: Request): Promise<Response> => {
      const body: string = await request.text();
      const timestamp: string =
        request.headers.get(DeliverySignature.timestampHeader) ?? "";
      const expected: string = `${DeliverySignature.prefix}${new Bun.CryptoHasher(
        "sha256",
        TestCallback.secret,
      )
        .update(`${timestamp}.${body}`)
        .digest("hex")}`;
      log.push({
        body,
        keyId: request.headers.get(DeliverySignature.keyHeader) ?? "",
        verified:
          request.headers.get(DeliverySignature.signatureHeader) === expected,
      });
      return new Response("", { status });
    },
    port: 0,
  });
  Servers.push(server);
  return server;
};

/**
 * Creates and tracks an in-memory migrated database.
 *
 * @returns {DatabaseServiceShape} Migrated in-memory database.
 */
const createDatabase = (): DatabaseServiceShape => {
  const database: DatabaseServiceShape = createTestDatabase();
  Databases.push(database);
  return database;
};

/**
 * Admits a job that asks to be told, then ends it as succeeded.
 *
 * @param {DatabaseServiceShape} database - Open database.
 * @param {string} callbackUrl - Where the outcome is owed.
 * @returns {Promise<Job>} The finished job.
 */
const finishedJob = async (
  database: DatabaseServiceShape,
  callbackUrl: string,
): Promise<Job> => {
  const repository: JobRepositoryShape = createJobRepository(
    database.database,
    TestCallback.publicBaseUrl,
  );
  const base: Job = createJobFixture(`delivery-${crypto.randomUUID()}`);
  const job: Job = { ...base, request: { ...base.request, callbackUrl } };
  await Effect.runPromise(repository.createIfCapacity(job, AmpleCapacity));
  await Effect.runPromise(
    repository.transition({
      changes: {},
      from: JobStatus.queued,
      id: job.id,
      to: JobStatus.cancelled,
    }),
  );
  return job;
};

/**
 * Runs one sender pass against a database and configuration.
 *
 * @param {DatabaseServiceShape} database - Open database.
 * @param {CallbacksConfig} config - Sender settings.
 * @returns {Promise<void>} Completion.
 */
const drain = (
  database: DatabaseServiceShape,
  config: CallbacksConfig = TestCallback,
): Promise<void> =>
  Effect.runPromise(
    HttpClient.HttpClient.pipe(
      Effect.flatMap(
        (client: HttpClient.HttpClient): Effect.Effect<void> =>
          drainOnce({
            client,
            config,
            repository: createCallbackRepository(database.database),
          }).pipe(Effect.orDie),
      ),
      Effect.provide(FetchHttpClient.layer),
    ),
  );

/**
 * Reads the single delivery row a database holds.
 *
 * @param {DatabaseServiceShape} database - Open database.
 * @returns {CallbackRow | undefined} The stored row.
 */
const onlyDelivery = (
  database: DatabaseServiceShape,
): CallbackRow | undefined =>
  database.database.select().from(callbackDeliveries).all()[0];

afterEach((): void => {
  for (const database of Databases.splice(0)) database.client.close();
  for (const server of Servers.splice(0)) server.stop(true);
});

describe("the callback sender", (): void => {
  test("delivers what a job owes, signed the way the receiver checks", async (): Promise<void> => {
    const log: Received[] = [];
    const receiver: Bun.Server<undefined> = startReceiver(200, log);
    const database: DatabaseServiceShape = createDatabase();
    const job: Job = await finishedJob(database, receiver.url.href);

    await drain(database);

    expect(log.length).toBe(OneRequest);
    expect(log[0]?.verified).toBe(true);
    expect(log[0]?.keyId).toBe(TestCallback.keyId);
    expect(JSON.parse(log[0]?.body ?? "{}").jobId).toBe(job.id);
    expect(onlyDelivery(database)?.state).toBe(DeliveryState.delivered);
  });

  test("sends the stored bytes verbatim, because the signature covers them", async (): Promise<void> => {
    const log: Received[] = [];
    const receiver: Bun.Server<undefined> = startReceiver(200, log);
    const database: DatabaseServiceShape = createDatabase();
    await finishedJob(database, receiver.url.href);
    const stored: string = onlyDelivery(database)?.payloadJson ?? "";

    await drain(database);

    expect(log[0]?.body).toBe(stored);
  });

  test("stops retrying once acknowledged", async (): Promise<void> => {
    const log: Received[] = [];
    const receiver: Bun.Server<undefined> = startReceiver(200, log);
    const database: DatabaseServiceShape = createDatabase();
    await finishedJob(database, receiver.url.href);

    await drain(database);
    await drain(database);

    expect(log.length).toBe(OneRequest);
  });

  test("keeps a delivery owed when the receiver is failing", async (): Promise<void> => {
    const log: Received[] = [];
    const receiver: Bun.Server<undefined> = startReceiver(503, log);
    const database: DatabaseServiceShape = createDatabase();
    await finishedJob(database, receiver.url.href);

    await drain(database);

    const row: CallbackRow | undefined = onlyDelivery(database);
    expect(row?.state).toBe(DeliveryState.pending);
    expect(row?.attempt).toBe(1);
    expect(row?.lastError).toContain("503");
    // Cleared, so a later pass can claim it rather than waiting out a lease
    // held by a sender that has already finished with it.
    expect(row?.claimedUntil).toBeNull();
  });

  test("waits out the backoff instead of retrying immediately", async (): Promise<void> => {
    const log: Received[] = [];
    const receiver: Bun.Server<undefined> = startReceiver(503, log);
    const database: DatabaseServiceShape = createDatabase();
    await finishedJob(database, receiver.url.href);

    await drain(database);
    await drain(database);

    expect(log.length).toBe(OneRequest);
  });

  test("gives up on a receiver that refuses the body", async (): Promise<void> => {
    const log: Received[] = [];
    const receiver: Bun.Server<undefined> = startReceiver(400, log);
    const database: DatabaseServiceShape = createDatabase();
    await finishedJob(database, receiver.url.href);

    await drain(database);

    expect(onlyDelivery(database)?.state).toBe(DeliveryState.exhausted);
    expect(log.length).toBe(OneRequest);
  });

  test("gives up on a receiver that is simply not there", async (): Promise<void> => {
    const database: DatabaseServiceShape = createDatabase();
    await finishedJob(database, "http://127.0.0.1:1/hook");

    await drain(database, { ...TestCallback, maxAttempts: 1 });

    const row: CallbackRow | undefined = onlyDelivery(database);
    expect(row?.state).toBe(DeliveryState.exhausted);
    // Kept rather than deleted: an operator asking why a caller was never told
    // needs the row and its reason to answer.
    expect(row?.lastError).toContain("could not be reached");
  });

  test("survives a database it could not read, rather than stopping", async (): Promise<void> => {
    // The loop is the only thing that ever delivers anything. If one failed
    // pass killed it, a transient database error would silently end every
    // callback the platform owes for the rest of the process's life.
    const failing: CallbackRepositoryShape = {
      claimDue: (): Effect.Effect<never, DatabaseError> =>
        Effect.fail(new DatabaseError({ message: "the database went away" })),
      settle: (): Effect.Effect<void, DatabaseError> => Effect.void,
    };

    const exit: Exit.Exit<void> = await Effect.runPromiseExit(
      HttpClient.HttpClient.pipe(
        Effect.flatMap(
          (client: HttpClient.HttpClient): Effect.Effect<void> =>
            safeDrainOnce({
              client,
              config: TestCallback,
              repository: failing,
            }),
        ),
        Effect.provide(FetchHttpClient.layer),
      ),
    );

    expect(Exit.isSuccess(exit)).toBe(true);
  });

  test("runs no loop at all without a secret to sign with", async (): Promise<void> => {
    // A deployment with no secret can have no pending rows, because a
    // submission asking for a callback is refused at admission.
    const log: Received[] = [];
    const receiver: Bun.Server<undefined> = startReceiver(200, log);
    const database: DatabaseServiceShape = createDatabase();
    await finishedJob(database, receiver.url.href);

    await Effect.runPromise(
      HttpClient.HttpClient.pipe(
        Effect.flatMap(
          (client: HttpClient.HttpClient): Effect.Effect<void> =>
            createNotifier({
              client,
              config: { ...TestCallback, secret: "" },
              repository: createCallbackRepository(database.database),
            }).run,
        ),
        Effect.provide(FetchHttpClient.layer),
      ),
    );

    expect(log.length).toBe(0);
    expect(onlyDelivery(database)?.state).toBe(DeliveryState.pending);
  });

  test("leases a claimed row so a second sender does not send it twice", async (): Promise<void> => {
    const database: DatabaseServiceShape = createDatabase();
    await finishedJob(database, "https://receiver.test/hook");
    const repository: CallbackRepositoryShape = createCallbackRepository(
      database.database,
    );
    const now: string = new Date().toISOString();
    const leaseUntil: string = new Date(Date.now() + 60_000).toISOString();

    const first: readonly CallbackDelivery[] = await Effect.runPromise(
      repository.claimDue(now, leaseUntil),
    );
    const second: readonly CallbackDelivery[] = await Effect.runPromise(
      repository.claimDue(now, leaseUntil),
    );

    expect(first.length).toBe(OneRow);
    expect(second.length).toBe(0);
  });

  test("reclaims a row whose lease expired, so a dead sender does not strand it", async (): Promise<void> => {
    const database: DatabaseServiceShape = createDatabase();
    await finishedJob(database, "https://receiver.test/hook");
    const repository: CallbackRepositoryShape = createCallbackRepository(
      database.database,
    );
    const past: string = new Date(Date.now() - 60_000).toISOString();
    const now: string = new Date().toISOString();

    await Effect.runPromise(repository.claimDue(past, past));
    const reclaimed: readonly CallbackDelivery[] = await Effect.runPromise(
      repository.claimDue(now, now),
    );

    expect(reclaimed.length).toBe(OneRow);
  });
});
