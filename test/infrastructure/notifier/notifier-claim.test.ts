import { afterEach, describe, expect, test } from "bun:test";
import type { DatabaseServiceShape } from "@app/infrastructure/database/database.types";
import { createCallbackRepository } from "@app/infrastructure/database/repository/callbacks/callback-repository.service";
import { createJobRepository } from "@app/infrastructure/database/repository/jobs/job-repository.service";
import { DeliveryBatch } from "@app/infrastructure/notifier/notifier.constants";
import type { CallbackRepositoryShape } from "@app/infrastructure/notifier/notifier.interface";
import type { CallbackDelivery } from "@app/infrastructure/notifier/notifier.types";
import { JobStatus } from "@app/modules/jobs/job.constants";
import type { JobRepositoryShape } from "@app/modules/jobs/job.interface";
import type { Job } from "@app/modules/jobs/job.types";
import {
  createJobFixture,
  createTestDatabase,
  TestCallback,
} from "@test/fixtures/platform.fixture";
import { Effect } from "effect";

/** Open in-memory databases requiring test cleanup. */
const Databases: DatabaseServiceShape[] = [];

/** A public address the guard accepts without a DNS round trip. */
const ReceiverUrl: string = "https://93.184.216.34/hook";

/** Queue capacity ample enough that admission never refuses. */
const AmpleCapacity: number = 10;

/** One delivery row. */
const OneRow: number = 1;

/** Rows queued beyond one batch, so the bound has something to leave behind. */
const Overflow: number = 5;

/** Milliseconds a lease runs for in these scenarios. */
const LeaseMs: number = 60_000;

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
 * Admits a job that asks to be told, then ends it, leaving one owed callback.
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
  const base: Job = createJobFixture(`claim-${crypto.randomUUID()}`);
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

afterEach((): void => {
  for (const database of Databases.splice(0)) database.client.close();
});

/**
 * How the outbox hands work to a sender.
 *
 * The lease is what stops two senders posting one event, and the bound is what
 * stops a backlog arriving as one burst of sockets. Both are properties of the
 * claim rather than of the delivery, so they are tested against the claim.
 */
describe("claiming owed callbacks", (): void => {
  test("leases a claimed row so a second sender does not send it twice", async (): Promise<void> => {
    const database: DatabaseServiceShape = createDatabase();
    await finishedJob(database, ReceiverUrl);
    const repository: CallbackRepositoryShape = createCallbackRepository(
      database.database,
    );
    const now: string = new Date().toISOString();
    const leaseUntil: string = new Date(Date.now() + LeaseMs).toISOString();

    const first: readonly CallbackDelivery[] = await Effect.runPromise(
      repository.claimDue(now, leaseUntil),
    );
    const second: readonly CallbackDelivery[] = await Effect.runPromise(
      repository.claimDue(now, leaseUntil),
    );

    expect(first.length).toBe(OneRow);
    expect(second.length).toBe(0);
  });

  test("takes a bounded batch, so a backlog does not arrive all at once", async (): Promise<void> => {
    // The sender attempts a claimed batch concurrently. After a receiver has
    // been down long enough for hundreds of retries to come due together, an
    // unbounded claim would open one socket per row in a single tick.
    const database: DatabaseServiceShape = createDatabase();
    for (let index = 0; index < DeliveryBatch + Overflow; index += 1) {
      await finishedJob(database, ReceiverUrl);
    }
    const repository: CallbackRepositoryShape = createCallbackRepository(
      database.database,
    );
    const now: string = new Date().toISOString();
    const leaseUntil: string = new Date(Date.now() + LeaseMs).toISOString();

    const claimed: readonly CallbackDelivery[] = await Effect.runPromise(
      repository.claimDue(now, leaseUntil),
    );

    expect(claimed.length).toBe(DeliveryBatch);
  });

  test("reclaims a row whose lease expired, so a dead sender does not strand it", async (): Promise<void> => {
    const database: DatabaseServiceShape = createDatabase();
    await finishedJob(database, ReceiverUrl);
    const repository: CallbackRepositoryShape = createCallbackRepository(
      database.database,
    );
    const past: string = new Date(Date.now() - LeaseMs).toISOString();
    const now: string = new Date().toISOString();

    await Effect.runPromise(repository.claimDue(past, past));
    const reclaimed: readonly CallbackDelivery[] = await Effect.runPromise(
      repository.claimDue(now, now),
    );

    expect(reclaimed.length).toBe(OneRow);
  });
});
