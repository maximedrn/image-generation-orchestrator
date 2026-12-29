import { afterEach, describe, expect, test } from "bun:test";
import type { DatabaseServiceShape } from "@app/infrastructure/database/database.types";
import { createJobRepository } from "@app/infrastructure/database/repository/jobs/job-repository.service";
import { JobStatus } from "@app/modules/jobs/job.constants";
import type { JobRepositoryShape } from "@app/modules/jobs/job.interface";
import type { Job } from "@app/modules/jobs/job.types";
import {
  createJobFixture,
  createTestDatabase,
  TestCallback,
} from "@test/fixtures/platform.fixture";
import { TestInstant } from "@test/fixtures/test.constants";
import { Effect, Option } from "effect";

/** Open in-memory databases requiring test cleanup. */
const Databases: DatabaseServiceShape[] = [];

/** Running-job ceiling wide enough that no case is refused by capacity. */
const AmpleCapacity: number = 10;

/** Durable ID used throughout the complete progress lifecycle. */
const MonotonicJob = { id: "sequence-monotonic" } as const;

afterEach((): void => {
  for (const database of Databases.splice(0)) {
    database.client.close();
  }
});

/**
 * Creates one tracked repository over a fresh migrated database.
 *
 * @returns {JobRepositoryShape} Repository over an in-memory database.
 */
const createRepository = (): JobRepositoryShape => {
  const database: DatabaseServiceShape = createTestDatabase();
  Databases.push(database);
  return createJobRepository(database.database, TestCallback.publicBaseUrl);
};

/**
 * Reads one job that is known to exist, failing the test when it does not.
 *
 * @param {JobRepositoryShape} repository - Repository under test.
 * @param {string} id - Durable job identifier.
 * @returns {Promise<Job>} The stored job.
 */
const readJob = async (
  repository: JobRepositoryShape,
  id: string,
): Promise<Job> => {
  const found: Option.Option<Job> = await Effect.runPromise(
    repository.getById(id),
  );
  if (Option.isNone(found)) throw new Error(`job ${id} disappeared`);
  return found.value;
};

/**
 * Admits one fixture job into an empty queue.
 *
 * @param {JobRepositoryShape} repository - Repository under test.
 * @param {string} id - Durable job identifier.
 * @returns {Promise<Job>} The admitted job as it was stored.
 */
const admit = async (
  repository: JobRepositoryShape,
  id: string,
): Promise<Job> => {
  const job: Job = createJobFixture(id);
  await Effect.runPromise(repository.createIfCapacity(job, AmpleCapacity));
  return readJob(repository, id);
};

describe("durable progress sequence", (): void => {
  test("an admitted job starts where a subscriber starts", async (): Promise<void> => {
    const repository: JobRepositoryShape = createRepository();
    const admitted: Job = await admit(repository, "sequence-admitted");
    // Zero is what a fresh subscriber assumes it has already seen, so a job
    // nothing has happened to owes no frame.
    expect(admitted.progressSequence).toBe(0);
  });

  test("leaving the queue advances it, though no transition ran", async (): Promise<void> => {
    const repository: JobRepositoryShape = createRepository();
    await admit(repository, "sequence-claimed");
    const claimed: Option.Option<Job> = await Effect.runPromise(
      repository.claim(
        "sequence-claimed",
        TestInstant.farFuture,
        AmpleCapacity,
      ),
    );
    expect(Option.isSome(claimed)).toBe(true);
    if (Option.isSome(claimed)) expect(claimed.value.progressSequence).toBe(1);
  });

  test("a sampling step advances it and stamps the row", async (): Promise<void> => {
    const repository: JobRepositoryShape = createRepository();
    await admit(repository, "sequence-progress");
    await Effect.runPromise(
      repository.claim(
        "sequence-progress",
        TestInstant.farFuture,
        AmpleCapacity,
      ),
    );
    const running: Job = await readJob(repository, "sequence-progress");
    await Effect.runPromise(
      repository.recordProgress("sequence-progress", {
        completed: 4,
        total: 20,
      }),
    );
    const stepped: Job = await readJob(repository, "sequence-progress");
    expect(stepped.progressSequence).toBe(running.progressSequence + 1);
    // The frame carries when the step happened, not when the job last moved
    // state, which on a long generation is minutes earlier.
    expect(stepped.updatedAt >= running.updatedAt).toBe(true);
  });

  test("a transition advances it even when nothing was sampled", async (): Promise<void> => {
    const repository: JobRepositoryShape = createRepository();
    await admit(repository, "sequence-failed");
    await Effect.runPromise(
      repository.claim("sequence-failed", TestInstant.farFuture, AmpleCapacity),
    );
    await Effect.runPromise(
      repository.transition({
        changes: { errorCode: "ENGINE_ERROR" },
        from: JobStatus.running,
        id: "sequence-failed",
        to: JobStatus.failed,
      }),
    );
    const failed: Job = await readJob(repository, "sequence-failed");
    // Claim, then failure. A client ordering by sequence can tell this apart
    // from a job that never began, which reports the same absent step count.
    expect(failed.progressSequence).toBe(2);
    expect(failed.progressStep).toBeUndefined();
  });

  test("cancelling a queued job advances it", async (): Promise<void> => {
    const repository: JobRepositoryShape = createRepository();
    await admit(repository, "sequence-cancelled");
    const cancelled: Option.Option<Job> = await Effect.runPromise(
      repository.requestCancellation("sequence-cancelled"),
    );
    expect(Option.isSome(cancelled)).toBe(true);
    if (Option.isSome(cancelled)) {
      expect(cancelled.value.status).toBe(JobStatus.cancelled);
      expect(cancelled.value.progressSequence).toBe(1);
    }
  });

  test("it never goes backwards across a job's whole life", async (): Promise<void> => {
    const repository: JobRepositoryShape = createRepository();
    await admit(repository, MonotonicJob.id);
    const seen: number[] = [];
    await Effect.runPromise(
      repository.claim(MonotonicJob.id, TestInstant.farFuture, AmpleCapacity),
    );
    seen.push((await readJob(repository, MonotonicJob.id)).progressSequence);
    await Effect.runPromise(
      repository.recordProgress(MonotonicJob.id, {
        completed: 1,
        total: 2,
      }),
    );
    seen.push((await readJob(repository, MonotonicJob.id)).progressSequence);
    await Effect.runPromise(
      repository.transition({
        changes: {},
        from: JobStatus.running,
        id: MonotonicJob.id,
        to: JobStatus.succeeded,
      }),
    );
    const finished: Job = await readJob(repository, MonotonicJob.id);
    seen.push(finished.progressSequence);
    expect(seen).toEqual([1, 2, 3]);
    expect(finished.progressStep).toBe(finished.progressSteps);
  });
});
