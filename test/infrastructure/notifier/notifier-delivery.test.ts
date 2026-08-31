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
import {
  HttpClient,
  HttpClientError,
  type HttpClientRequest,
  HttpClientResponse,
} from "@effect/platform";
import {
  createJobFixture,
  createTestDatabase,
  TestCallback,
} from "@test/fixtures/platform.fixture";
import { Effect, Exit } from "effect";

/** Open in-memory databases requiring test cleanup. */
const Databases: DatabaseServiceShape[] = [];

/**
 * A public address the guard accepts without a DNS round trip.
 *
 * A literal, so resolution is local and the suite does not depend on the
 * network. It is never actually connected to: the client below is a stub, in
 * the same way the segmentation service tests its own notifier.
 */
const ReceiverUrl: string = "https://93.184.216.34/hook";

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
 * Builds a receiver that answers a fixed status and records what it verified.
 *
 * A stub client rather than a listening server, because the address guard now
 * refuses loopback -- which is the point of the guard, and the same trade the
 * segmentation service makes when it tests its own notifier against a mock
 * transport and a public URL.
 *
 * The verification is spelled out here rather than by calling the sender's own
 * signing helper, so what this test proves is that the sender satisfies an
 * independently stated rule rather than that it agrees with itself.
 *
 * @param {number} status - Status every request is answered with.
 * @param {Received[]} log - Where each request is recorded.
 * @returns {HttpClient.HttpClient} Stub client.
 */
const receiverAnswering = (
  status: number,
  log: Received[],
): HttpClient.HttpClient =>
  HttpClient.make(
    (
      request: HttpClientRequest.HttpClientRequest,
    ): Effect.Effect<HttpClientResponse.HttpClientResponse> =>
      Effect.sync((): HttpClientResponse.HttpClientResponse => {
        const body: string =
          request.body._tag === "Uint8Array"
            ? new TextDecoder().decode(request.body.body)
            : "";
        const timestamp: string =
          request.headers[DeliverySignature.timestampHeader] ?? "";
        const expected: string = `${DeliverySignature.prefix}${new Bun.CryptoHasher(
          "sha256",
          TestCallback.secret,
        )
          .update(`${timestamp}.${body}`)
          .digest("hex")}`;
        log.push({
          body,
          keyId: request.headers[DeliverySignature.keyHeader] ?? "",
          verified:
            request.headers[DeliverySignature.signatureHeader] === expected,
        });
        return HttpClientResponse.fromWeb(
          request,
          new Response("", { status }),
        );
      }),
  );

/** A client standing for a receiver that cannot be reached at all. */
const unreachableReceiver: HttpClient.HttpClient = HttpClient.make(
  (
    request: HttpClientRequest.HttpClientRequest,
  ): Effect.Effect<never, HttpClientError.RequestError> =>
    Effect.fail(
      new HttpClientError.RequestError({
        reason: "Transport",
        request,
      }),
    ),
);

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
  client: HttpClient.HttpClient,
  config: CallbacksConfig = TestCallback,
): Promise<void> =>
  Effect.runPromise(
    drainOnce({
      client,
      config,
      repository: createCallbackRepository(database.database),
    }).pipe(Effect.orDie),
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
});

describe("the callback sender", (): void => {
  test("delivers what a job owes, signed the way the receiver checks", async (): Promise<void> => {
    const log: Received[] = [];
    const client: HttpClient.HttpClient = receiverAnswering(200, log);
    const database: DatabaseServiceShape = createDatabase();
    const job: Job = await finishedJob(database, ReceiverUrl);

    await drain(database, client);

    expect(log.length).toBe(OneRequest);
    expect(log[0]?.verified).toBe(true);
    expect(log[0]?.keyId).toBe(TestCallback.keyId);
    expect(JSON.parse(log[0]?.body ?? "{}").jobId).toBe(job.id);
    expect(onlyDelivery(database)?.state).toBe(DeliveryState.delivered);
  });

  test("sends the stored bytes verbatim, because the signature covers them", async (): Promise<void> => {
    const log: Received[] = [];
    const client: HttpClient.HttpClient = receiverAnswering(200, log);
    const database: DatabaseServiceShape = createDatabase();
    await finishedJob(database, ReceiverUrl);
    const stored: string = onlyDelivery(database)?.payloadJson ?? "";

    await drain(database, client);

    expect(log[0]?.body).toBe(stored);
  });

  test("stops retrying once acknowledged", async (): Promise<void> => {
    const log: Received[] = [];
    const client: HttpClient.HttpClient = receiverAnswering(200, log);
    const database: DatabaseServiceShape = createDatabase();
    await finishedJob(database, ReceiverUrl);

    await drain(database, client);
    await drain(database, client);

    expect(log.length).toBe(OneRequest);
  });

  test("keeps a delivery owed when the receiver is failing", async (): Promise<void> => {
    const log: Received[] = [];
    const client: HttpClient.HttpClient = receiverAnswering(503, log);
    const database: DatabaseServiceShape = createDatabase();
    await finishedJob(database, ReceiverUrl);

    await drain(database, client);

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
    const client: HttpClient.HttpClient = receiverAnswering(503, log);
    const database: DatabaseServiceShape = createDatabase();
    await finishedJob(database, ReceiverUrl);

    await drain(database, client);
    await drain(database, client);

    expect(log.length).toBe(OneRequest);
  });

  test("refuses a receiver that answers with a redirect", async (): Promise<void> => {
    // Redirects are not followed, so a receiver that passed the address check
    // cannot hand the platform a second address that never did. Reported as a
    // refusal rather than retried: it will not change.
    const log: Received[] = [];
    const client: HttpClient.HttpClient = receiverAnswering(302, log);
    const database: DatabaseServiceShape = createDatabase();
    await finishedJob(database, ReceiverUrl);

    await drain(database, client);

    expect(onlyDelivery(database)?.state).toBe(DeliveryState.exhausted);
    expect(onlyDelivery(database)?.lastError).toContain("302");
  });

  test("refuses to deliver to an address that turned internal", async (): Promise<void> => {
    // The admission check is not the one that protects: a name that resolved
    // publicly when the job was accepted can resolve to loopback by the time
    // its result is ready. The delivery-time check is what catches that.
    const log: Received[] = [];
    const client: HttpClient.HttpClient = receiverAnswering(200, log);
    const database: DatabaseServiceShape = createDatabase();
    await finishedJob(database, "https://127.0.0.1/hook");

    await drain(database, client);

    expect(log.length).toBe(0);
    expect(onlyDelivery(database)?.state).toBe(DeliveryState.exhausted);
    expect(onlyDelivery(database)?.lastError).toContain("public hosts");
  });

  test("gives up on a receiver that refuses the body", async (): Promise<void> => {
    const log: Received[] = [];
    const client: HttpClient.HttpClient = receiverAnswering(400, log);
    const database: DatabaseServiceShape = createDatabase();
    await finishedJob(database, ReceiverUrl);

    await drain(database, client);

    expect(onlyDelivery(database)?.state).toBe(DeliveryState.exhausted);
    expect(log.length).toBe(OneRequest);
  });

  test("gives up on a receiver that is simply not there", async (): Promise<void> => {
    const database: DatabaseServiceShape = createDatabase();
    await finishedJob(database, ReceiverUrl);

    await drain(database, unreachableReceiver, {
      ...TestCallback,
      maxAttempts: 1,
    });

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

    const exit: Exit.Exit<void, unknown> = await Effect.runPromiseExit(
      safeDrainOnce({
        client: unreachableReceiver,
        config: TestCallback,
        repository: failing,
      }),
    );

    expect(Exit.isSuccess(exit)).toBe(true);
  });

  test("runs no loop at all without a secret to sign with", async (): Promise<void> => {
    // A deployment with no secret can have no pending rows, because a
    // submission asking for a callback is refused at admission.
    const log: Received[] = [];
    const client: HttpClient.HttpClient = receiverAnswering(200, log);
    const database: DatabaseServiceShape = createDatabase();
    await finishedJob(database, ReceiverUrl);

    await Effect.runPromise(
      createNotifier({
        client,
        config: { ...TestCallback, secret: "" },
        repository: createCallbackRepository(database.database),
      }).run,
    );

    expect(log.length).toBe(0);
    expect(onlyDelivery(database)?.state).toBe(DeliveryState.pending);
  });

  test("leases a claimed row so a second sender does not send it twice", async (): Promise<void> => {
    const database: DatabaseServiceShape = createDatabase();
    await finishedJob(database, ReceiverUrl);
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
    await finishedJob(database, ReceiverUrl);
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
