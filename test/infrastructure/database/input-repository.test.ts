import { afterEach, describe, expect, test } from "bun:test";
import type { DatabaseServiceShape } from "@app/infrastructure/database/database.types";
import { createInputRepository } from "@app/infrastructure/database/repository/inputs/input-repository.service";
import { createJobRepository } from "@app/infrastructure/database/repository/jobs/job-repository.service";
import type { InputRepositoryShape } from "@app/modules/images/image.interface";
import type { InputImage } from "@app/modules/images/image.types";
import { JobStatus } from "@app/modules/jobs/job.constants";
import type { JobRepositoryShape } from "@app/modules/jobs/job.interface";
import type { Job } from "@app/modules/jobs/job.types";
import {
  createInputImageFixture,
  createJobFixture,
  createTestDatabase,
  TestCallback,
  TestIdentifier,
} from "@test/fixtures/platform.fixture";
import { TestInstant } from "@test/fixtures/test.constants";
import { Effect, Option } from "effect";

/** Databases opened by the running test. */
const OpenDatabases: DatabaseServiceShape[] = [];

/** One durable input registry over a migrated in-memory database. */
interface RegistryFixture {
  readonly inputs: InputRepositoryShape;
  readonly jobs: JobRepositoryShape;
}

/**
 * Opens one tracked registry so its database is always closed afterwards.
 *
 * @returns {RegistryFixture} Input and job repositories over one database.
 */
const openRegistry = (): RegistryFixture => {
  const database: DatabaseServiceShape = createTestDatabase();
  OpenDatabases.push(database);
  return {
    inputs: createInputRepository(database.database),
    jobs: createJobRepository(database.database, TestCallback.publicBaseUrl),
  };
};

/** Instant every fixture upload is stamped with. */
const Uploaded: string = TestInstant.created;

/** Cutoff strictly after the fixture uploads, so they all count as expired. */
const AfterUpload: string = TestInstant.leaseRenewed;

afterEach((): void => {
  for (const database of OpenDatabases.splice(0)) database.client.close();
});

describe("durable input registry", (): void => {
  test("reads back an upload it registered", async (): Promise<void> => {
    const registry: RegistryFixture = openRegistry();
    const image: InputImage = createInputImageFixture(TestIdentifier.image);
    const stored: Option.Option<InputImage> = await Effect.runPromise(
      registry.inputs
        .create(image)
        .pipe(Effect.zipRight(registry.inputs.getById(image.id))),
    );
    expect(Option.getOrNull(stored)).toEqual(image);
  });

  test("lists exactly the uploads one job linked", async (): Promise<void> => {
    const registry: RegistryFixture = openRegistry();
    const linked: InputImage = createInputImageFixture(TestIdentifier.image);
    const unlinked: InputImage = createInputImageFixture(TestIdentifier.mask);
    const listed: readonly InputImage[] = await Effect.runPromise(
      Effect.gen(function* listEffect() {
        yield* registry.inputs.create(linked);
        yield* registry.inputs.create(unlinked);
        yield* registry.inputs.linkJob("job-a", [linked.id]);
        return yield* registry.inputs.listForJob("job-a");
      }),
    );
    expect(listed).toEqual([linked]);
  });

  test("tolerates the same link being written twice", async (): Promise<void> => {
    const registry: RegistryFixture = openRegistry();
    const image: InputImage = createInputImageFixture(TestIdentifier.image);
    const listed: readonly InputImage[] = await Effect.runPromise(
      Effect.gen(function* duplicateEffect() {
        yield* registry.inputs.create(image);
        yield* registry.inputs.linkJob("job-a", [image.id, image.id]);
        yield* registry.inputs.linkJob("job-a", [image.id]);
        return yield* registry.inputs.listForJob("job-a");
      }),
    );
    expect(listed).toHaveLength(1);
  });

  test("expires an upload no job references", async (): Promise<void> => {
    const registry: RegistryFixture = openRegistry();
    const image: InputImage = createInputImageFixture(TestIdentifier.image);
    const expired: readonly InputImage[] = await Effect.runPromise(
      registry.inputs
        .create(image)
        .pipe(Effect.zipRight(registry.inputs.listExpired(AfterUpload))),
    );
    expect(expired).toEqual([image]);
  });

  // Age alone is not enough: a queued job may reference an image uploaded long
  // before an engine became free, and removing it would fail the job at
  // submission for something admission had already accepted.
  test("spares an upload a queued job still references", async (): Promise<void> => {
    const registry: RegistryFixture = openRegistry();
    const image: InputImage = createInputImageFixture(TestIdentifier.image);
    const queued: Job = createJobFixture("waiting-job");
    const expired: readonly InputImage[] = await Effect.runPromise(
      Effect.gen(function* reservedEffect() {
        yield* registry.inputs.create(image);
        yield* registry.jobs.createIfCapacity(queued, 10);
        yield* registry.inputs.linkJob(queued.id, [image.id]);
        return yield* registry.inputs.listExpired(AfterUpload);
      }),
    );
    expect(expired).toEqual([]);
  });

  test("expires an upload once the job that referenced it is terminal", async (): Promise<void> => {
    const registry: RegistryFixture = openRegistry();
    const image: InputImage = createInputImageFixture(TestIdentifier.image);
    const job: Job = createJobFixture("finished-job");
    const expired: readonly InputImage[] = await Effect.runPromise(
      Effect.gen(function* terminalEffect() {
        yield* registry.inputs.create(image);
        yield* registry.jobs.createIfCapacity(job, 10);
        yield* registry.inputs.linkJob(job.id, [image.id]);
        yield* registry.jobs.transition({
          changes: {},
          from: JobStatus.queued,
          id: job.id,
          to: JobStatus.cancelled,
        });
        return yield* registry.inputs.listExpired(AfterUpload);
      }),
    );
    expect(expired).toEqual([image]);
  });

  test("keeps an upload younger than the cutoff", async (): Promise<void> => {
    const registry: RegistryFixture = openRegistry();
    const image: InputImage = createInputImageFixture(TestIdentifier.image);
    const expired: readonly InputImage[] = await Effect.runPromise(
      registry.inputs
        .create(image)
        .pipe(Effect.zipRight(registry.inputs.listExpired(Uploaded))),
    );
    expect(expired).toEqual([]);
  });

  test("forgets a removed upload and the links that named it", async (): Promise<void> => {
    const registry: RegistryFixture = openRegistry();
    const image: InputImage = createInputImageFixture(TestIdentifier.image);
    const remaining: Option.Option<InputImage> = await Effect.runPromise(
      Effect.gen(function* deleteEffect() {
        yield* registry.inputs.create(image);
        yield* registry.inputs.linkJob("job-a", [image.id]);
        yield* registry.inputs.deleteMany([image.id]);
        return yield* registry.inputs.getById(image.id);
      }),
    );
    expect(Option.isNone(remaining)).toBe(true);
    expect(
      await Effect.runPromise(registry.inputs.listForJob("job-a")),
    ).toEqual([]);
  });
});
