import { afterEach, describe, expect, test } from "bun:test";
import type { CallbackRow } from "@app/infrastructure/database/database.schema";
import { callbackDeliveries } from "@app/infrastructure/database/database.schema";
import type { DatabaseServiceShape } from "@app/infrastructure/database/database.types";
import { createJobRepository } from "@app/infrastructure/database/repository/jobs/job-repository.service";
import { DeliveryState } from "@app/infrastructure/notifier/notifier.constants";
import type { CallbackPayload } from "@app/infrastructure/notifier/notifier.types";
import { JobMessage, JobStatus } from "@app/modules/jobs/job.constants";
import type { JobRepositoryShape } from "@app/modules/jobs/job.interface";
import type { Job, JobResult } from "@app/modules/jobs/job.types";
import {
  createJobFixture,
  createTestDatabase,
  TestCallback,
} from "@test/fixtures/platform.fixture";
import { Effect, Option } from "effect";

/** The columns a scenario inspects on a stored delivery. */
interface StoredDelivery {
  readonly payloadJson: string;
  readonly state: string;
  readonly url: string;
}

/** Open in-memory databases requiring test cleanup. */
const Databases: DatabaseServiceShape[] = [];

/** Where a caller in these tests asks to be told. */
const ReceiverUrl: string = "https://receiver.test/hook";

/** Queue capacity ample enough that admission never refuses. */
const AmpleCapacity: number = 10;

/** Rows expected when exactly one callback is owed. */
const OneRow: number = 1;

/** Rows expected when nothing is owed. */
const NoRows: number = 0;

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
 * Admits a job, optionally asking to be told when it ends.
 *
 * @param {JobRepositoryShape} repository - Persistence adapter.
 * @param {string} id - Job identifier.
 * @param {string | undefined} callbackUrl - Where to deliver the outcome.
 * @returns {Promise<Job>} The admitted job.
 */
const admit = async (
  repository: JobRepositoryShape,
  id: string,
  callbackUrl?: string,
): Promise<Job> => {
  const base: Job = createJobFixture(id);
  const job: Job = {
    ...base,
    request: {
      ...base.request,
      ...Option.match(Option.fromNullable(callbackUrl), {
        onNone: (): Record<string, never> => ({}),
        onSome: (url: string): { readonly callbackUrl: string } => ({
          callbackUrl: url,
        }),
      }),
    },
  };
  await Effect.runPromise(repository.createIfCapacity(job, AmpleCapacity));
  return job;
};

/**
 * Reads every delivery row a database holds.
 *
 * @param {DatabaseServiceShape} database - Open database.
 * @returns {readonly StoredDelivery[]} Stored rows.
 */
const storedDeliveries = (
  database: DatabaseServiceShape,
): readonly StoredDelivery[] =>
  database.database
    .select({
      payloadJson: callbackDeliveries.payloadJson,
      state: callbackDeliveries.state,
      url: callbackDeliveries.url,
    })
    .from(callbackDeliveries)
    .all();

/**
 * Runs a job from queued to running, which every terminal path passes through.
 *
 * @param {JobRepositoryShape} repository - Persistence adapter.
 * @param {string} id - Job identifier.
 * @returns {Promise<void>} Completion.
 */
const start = async (
  repository: JobRepositoryShape,
  id: string,
): Promise<void> => {
  await Effect.runPromise(
    repository.transition({
      changes: {},
      from: JobStatus.queued,
      id,
      to: JobStatus.running,
    }),
  );
};

afterEach((): void => {
  for (const database of Databases.splice(0)) {
    database.client.close();
  }
});

describe("callbacks owed by a terminal transition", (): void => {
  test("writes what a succeeded job owes, with links to its results", async (): Promise<void> => {
    const database: DatabaseServiceShape = createDatabase();
    const repository: JobRepositoryShape = createJobRepository(
      database.database,
      TestCallback.publicBaseUrl,
    );
    const job: Job = await admit(repository, "owed-success", ReceiverUrl);
    await start(repository, job.id);
    const results: readonly JobResult[] = [
      {
        index: 0,
        jobId: job.id,
        mimeType: "image/png",
        path: "a.png",
        sha256: "a",
        sizeBytes: 1,
      },
      {
        index: 1,
        jobId: job.id,
        mimeType: "image/png",
        path: "b.png",
        sha256: "b",
        sizeBytes: 2,
      },
    ];
    await Effect.runPromise(repository.saveResults(results));

    await Effect.runPromise(
      repository.transition({
        changes: {},
        from: JobStatus.running,
        id: job.id,
        to: JobStatus.succeeded,
      }),
    );

    const rows: readonly StoredDelivery[] = storedDeliveries(database);
    expect(rows.length).toBe(OneRow);
    expect(rows[0]?.state).toBe(DeliveryState.pending);
    expect(rows[0]?.url).toBe(ReceiverUrl);

    const payload: CallbackPayload = JSON.parse(
      rows[0]?.payloadJson ?? "{}",
    ) as CallbackPayload;
    expect(payload.type).toBe(JobStatus.succeeded);
    expect(payload.jobId).toBe(job.id);
    expect(payload.resultUrls).toEqual([
      `${TestCallback.publicBaseUrl}/v1/jobs/${job.id}/results/0`,
      `${TestCallback.publicBaseUrl}/v1/jobs/${job.id}/results/1`,
    ]);
  });

  test("names the same event in the row and in the body it holds", async (): Promise<void> => {
    // The receiver deduplicates on what is inside the body. If the two drifted
    // apart, the stored row would name an event nothing could be matched to.
    const database: DatabaseServiceShape = createDatabase();
    const repository: JobRepositoryShape = createJobRepository(
      database.database,
      TestCallback.publicBaseUrl,
    );
    const job: Job = await admit(repository, "owed-event-id", ReceiverUrl);

    await Effect.runPromise(
      repository.transition({
        changes: {},
        from: JobStatus.queued,
        id: job.id,
        to: JobStatus.cancelled,
      }),
    );

    const stored: readonly CallbackRow[] = database.database
      .select()
      .from(callbackDeliveries)
      .all();
    const payload: CallbackPayload = JSON.parse(
      stored[0]?.payloadJson ?? "{}",
    ) as CallbackPayload;
    expect(payload.eventId).toBe(stored[0]?.eventId ?? "");
  });

  test("reports a failure in the same words the polling API uses", async (): Promise<void> => {
    const database: DatabaseServiceShape = createDatabase();
    const repository: JobRepositoryShape = createJobRepository(
      database.database,
      TestCallback.publicBaseUrl,
    );
    const job: Job = await admit(repository, "owed-failure", ReceiverUrl);
    await start(repository, job.id);

    await Effect.runPromise(
      repository.transition({
        changes: { errorCode: "ENGINE", errorMessage: "the engine gave up" },
        from: JobStatus.running,
        id: job.id,
        to: JobStatus.failed,
      }),
    );

    const payload: CallbackPayload = JSON.parse(
      storedDeliveries(database)[0]?.payloadJson ?? "{}",
    ) as CallbackPayload;
    // The engine's own message is written for an operator reading a log. A
    // caller should not learn more about the platform's internals by asking to
    // be told than by asking.
    expect(payload.type).toBe(JobStatus.failed);
    expect(payload.error).toBe(JobMessage.generationFailed);
    expect(payload.error).not.toContain("the engine gave up");
    expect(payload.resultUrls).toBeUndefined();
  });

  test("owes nothing to a caller who never asked to be told", async (): Promise<void> => {
    const database: DatabaseServiceShape = createDatabase();
    const repository: JobRepositoryShape = createJobRepository(
      database.database,
      TestCallback.publicBaseUrl,
    );
    const job: Job = await admit(repository, "owed-nothing");
    await start(repository, job.id);

    await Effect.runPromise(
      repository.transition({
        changes: {},
        from: JobStatus.running,
        id: job.id,
        to: JobStatus.succeeded,
      }),
    );

    expect(storedDeliveries(database).length).toBe(NoRows);
  });

  test("owes nothing while the job is still going", async (): Promise<void> => {
    // A running job that goes back to `queued` for a retry has no outcome yet,
    // and telling the caller it failed would be a lie the retry then contradicts.
    const database: DatabaseServiceShape = createDatabase();
    const repository: JobRepositoryShape = createJobRepository(
      database.database,
      TestCallback.publicBaseUrl,
    );
    const job: Job = await admit(repository, "owed-later", ReceiverUrl);
    await start(repository, job.id);

    await Effect.runPromise(
      repository.transition({
        changes: {},
        from: JobStatus.running,
        id: job.id,
        to: JobStatus.queued,
      }),
    );

    expect(storedDeliveries(database).length).toBe(NoRows);
  });

  test("owes nothing when the transition matched no job", async (): Promise<void> => {
    // The enqueue rides the same transaction as the state change, so a
    // transition whose guard did not match cannot leave a callback behind for
    // an outcome that never happened.
    const database: DatabaseServiceShape = createDatabase();
    const repository: JobRepositoryShape = createJobRepository(
      database.database,
      TestCallback.publicBaseUrl,
    );
    const job: Job = await admit(repository, "owed-none-raced", ReceiverUrl);

    await Effect.runPromise(
      repository.transition({
        changes: {},
        from: JobStatus.running,
        id: job.id,
        to: JobStatus.succeeded,
      }),
    );

    expect(storedDeliveries(database).length).toBe(NoRows);
  });
});
