import { afterEach, describe, expect, test } from "bun:test";
import type { DatabaseServiceShape } from "@app/infrastructure/database/database.types";
import { createJobRepository } from "@app/infrastructure/database/repository/jobs/job-repository.service";
import { AdmissionKind } from "@app/modules/jobs/job.constants";
import type { JobRepositoryShape } from "@app/modules/jobs/job.interface";
import type {
  Admission,
  IdempotentRequest,
  Job,
} from "@app/modules/jobs/job.types";
import {
  createJobFixture,
  createTestDatabase,
  TestCallback,
} from "@test/fixtures/platform.fixture";
import { Effect } from "effect";

/** One caller, since these scenarios are about keys and not identity. */
const TestScope: string = "scope-a";

/** Open in-memory databases requiring test cleanup. */
const Databases: DatabaseServiceShape[] = [];

/** One idempotency key, reused across the retry scenarios. */
const RetryKey: string = "retry-key";

/** Digest standing for one request across its retries. */
const SameRequestHash: string = "hash-a";

/** Digest standing for a materially different request. */
const OtherRequestHash: string = "hash-b";

/** Durable queue capacity ample enough that only the key ever refuses. */
const AmpleCapacity: number = 10;

/** Number of identical submissions raced against one key. */
const RacingSubmissionCount: number = 100;

/** Jobs expected in the queue when exactly one submission was admitted. */
const OneJob: number = 1;

/** Jobs expected when two submissions carried no key at all. */
const TwoJobs: number = 2;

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

afterEach((): void => {
  for (const database of Databases.splice(0)) {
    database.client.close();
  }
});

describe("SQLite job repository idempotency", (): void => {
  test("keeps one caller's key from answering another caller's submission", async (): Promise<void> => {
    // The key is a string the caller picks. Two callers picking the same one is
    // not a retry, and handing the second the first's job would hand them
    // someone else's work.
    const repository: JobRepositoryShape = createJobRepository(
      createDatabase().database,
      TestCallback.publicBaseUrl,
    );
    const mine: Job = createJobFixture("scoped-mine");
    const theirs: Job = createJobFixture("scoped-theirs");

    const first: Admission = await Effect.runPromise(
      repository.createIfCapacity(mine, AmpleCapacity, {
        key: RetryKey,
        requestHash: SameRequestHash,
        scope: "caller-a",
      }),
    );
    const second: Admission = await Effect.runPromise(
      repository.createIfCapacity(theirs, AmpleCapacity, {
        key: RetryKey,
        requestHash: SameRequestHash,
        scope: "caller-b",
      }),
    );

    expect(first.kind).toBe(AdmissionKind.accepted);
    // Accepted, not replayed: the other caller's ledger entry is not theirs to
    // be answered from.
    expect(second.kind).toBe(AdmissionKind.accepted);
  });

  test("replays the first job for an identical submission", async (): Promise<void> => {
    const repository: JobRepositoryShape = createJobRepository(
      createDatabase().database,
      TestCallback.publicBaseUrl,
    );
    const claim: IdempotentRequest = {
      key: RetryKey,
      requestHash: SameRequestHash,
      scope: TestScope,
    };
    const first: Admission = await Effect.runPromise(
      repository.createIfCapacity(
        createJobFixture("first"),
        AmpleCapacity,
        claim,
      ),
    );
    const second: Admission = await Effect.runPromise(
      repository.createIfCapacity(
        createJobFixture("second"),
        AmpleCapacity,
        claim,
      ),
    );
    expect(first.kind).toBe(AdmissionKind.accepted);
    // Answered with the first job, and nothing queued a second time: a
    // retried POST must not double the work.
    expect(second.kind).toBe(AdmissionKind.replayed);
    expect(second.kind === AdmissionKind.replayed && second.jobId).toBe(
      "first",
    );
    const queued: number = await Effect.runPromise(repository.countQueued());
    expect(queued).toBe(OneJob);
  });

  test("refuses a spent key offered with a different request", async (): Promise<void> => {
    const repository: JobRepositoryShape = createJobRepository(
      createDatabase().database,
      TestCallback.publicBaseUrl,
    );
    await Effect.runPromise(
      repository.createIfCapacity(createJobFixture("first"), AmpleCapacity, {
        key: RetryKey,
        requestHash: SameRequestHash,
        scope: TestScope,
      }),
    );
    const clash: Admission = await Effect.runPromise(
      repository.createIfCapacity(createJobFixture("other"), AmpleCapacity, {
        key: RetryKey,
        requestHash: OtherRequestHash,
        scope: TestScope,
      }),
    );
    // Whichever of the two the server picked would be wrong for the other,
    // so it picks neither.
    expect(clash.kind).toBe(AdmissionKind.conflicted);
    const queued: number = await Effect.runPromise(repository.countQueued());
    expect(queued).toBe(OneJob);
  });

  test("never deduplicates a submission that carried no key", async (): Promise<void> => {
    const repository: JobRepositoryShape = createJobRepository(
      createDatabase().database,
      TestCallback.publicBaseUrl,
    );
    await Effect.runPromise(
      repository.createIfCapacity(createJobFixture("plain-one"), AmpleCapacity),
    );
    await Effect.runPromise(
      repository.createIfCapacity(createJobFixture("plain-two"), AmpleCapacity),
    );
    // Idempotency is opt-in; two plain requests are two jobs.
    const queued: number = await Effect.runPromise(repository.countQueued());
    expect(queued).toBe(TwoJobs);
  });

  test("admits one job when identical submissions race", async (): Promise<void> => {
    const repository: JobRepositoryShape = createJobRepository(
      createDatabase().database,
      TestCallback.publicBaseUrl,
    );
    const claim: IdempotentRequest = {
      key: RetryKey,
      requestHash: SameRequestHash,
      scope: TestScope,
    };
    const attempts: readonly Promise<Admission>[] = Array.from(
      { length: RacingSubmissionCount },
      (_unused: unknown, index: number): Promise<Admission> =>
        Effect.runPromise(
          repository.createIfCapacity(
            createJobFixture(`racing-${index}`),
            RacingSubmissionCount,
            claim,
          ),
        ),
    );
    const settled: readonly Admission[] = await Promise.all(attempts);
    // The claim is inside the transaction, so exactly one caller owns it
    // however many arrive together. A read before the call would let all of
    // them past.
    const accepted: number = settled.filter(
      (one: Admission): boolean => one.kind === AdmissionKind.accepted,
    ).length;
    expect(accepted).toBe(OneJob);
    const queued: number = await Effect.runPromise(repository.countQueued());
    expect(queued).toBe(OneJob);
  });
});
