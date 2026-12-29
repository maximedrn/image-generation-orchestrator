import { afterEach, describe, expect, test } from "bun:test";
import type { EngineConfig } from "@app/core/config/config.types";
import { DatabaseError, StorageError } from "@app/core/errors/error.types";
import type { DispatcherWorkerDependencies } from "@app/infrastructure/dispatcher/dispatcher.types";
import {
  bindJobLoras,
  resolveJobImages,
  submitGeneration,
} from "@app/infrastructure/dispatcher/stages/dispatcher-resolution.service";
import {
  collectExpiredInputs,
  createRetentionCutoff,
  safeCollectExpiredInputs,
} from "@app/infrastructure/dispatcher/stages/dispatcher-retention.service";
import type {
  EngineGatewayError,
  EngineGatewayShape,
} from "@app/infrastructure/engine/engine.interface";
import type {
  EngineCapabilities,
  EngineGenerationRequest,
  EngineJob,
  EngineLoraBinding,
  EngineReservation,
  EngineSubmission,
} from "@app/infrastructure/engine/engine.types";
import type { InputImage } from "@app/modules/images/image.types";
import type { Job } from "@app/modules/jobs/job.types";
import {
  createCapabilitiesFixture,
  createStubCatalog,
} from "@test/fixtures/engine.fixture";
import {
  createMemoryInputRepository,
  createMemoryInputStorage,
  type MemoryInputRegistry,
} from "@test/fixtures/input.fixture";
import {
  createInputImageFixture,
  createJobFixture,
  createPlatformConfigFixture,
  getFirstEngineFixture,
  JobRequestFixture,
  TestIdentifier,
} from "@test/fixtures/platform.fixture";
import { TestImagePayload, TestTempRoot } from "@test/fixtures/test.constants";
import { Effect, Exit, Stream } from "effect";

/** Registries opened by the running test, so state never leaks between them. */
const OpenRegistries: MemoryInputRegistry[] = [];

/**
 * Builds worker dependencies whose only real ports are the input ones.
 *
 * Narrowed on purpose: resolution and retention touch nothing else, and a
 * scenario that starts reaching for another port should fail loudly here
 * rather than quietly exercise a stub nobody meant to provide.
 *
 * @param {MemoryInputRegistry} registry - Upload registry backing the worker.
 * @returns {DispatcherWorkerDependencies} Dependencies for a resolution pass.
 */
const createResolutionDependencies = (
  registry: MemoryInputRegistry,
): DispatcherWorkerDependencies =>
  ({
    config: createPlatformConfigFixture(
      `${TestTempRoot}/dispatcher-resolution`,
    ),
    inputRepository: registry.repository,
    inputs: createMemoryInputStorage(),
  }) as unknown as DispatcherWorkerDependencies;

/**
 * Reads the single engine the fixture configuration registers.
 *
 * @param {DispatcherWorkerDependencies} dependencies - Worker dependencies.
 * @returns {EngineReservation} Reservation on that engine.
 */
const reservationOf = (
  dependencies: DispatcherWorkerDependencies,
): EngineReservation => ({
  engine: getFirstEngineFixture(dependencies.config),
});

/**
 * Builds a gateway that records what it was asked to submit.
 *
 * @param {EngineGenerationRequest[]} submitted - Mutable list filled in place.
 * @returns {EngineGatewayShape} Recording gateway.
 */
const createRecordingGateway = (
  submitted: EngineGenerationRequest[],
): EngineGatewayShape => ({
  cancel: (): Effect.Effect<EngineJob, EngineGatewayError> =>
    Effect.die("unused"),
  capabilities: (): Effect.Effect<EngineCapabilities, EngineGatewayError> =>
    Effect.die("unused"),
  /**
   * Supplies the simulated engine stream.
   * @return {Stream.Stream<EngineJob, EngineGatewayError>} Fixture updates.
   */
  observe: (): Stream.Stream<EngineJob> => Stream.empty,
  poll: (): Effect.Effect<EngineJob, EngineGatewayError> =>
    Effect.die("unused"),
  submit: (
    _engine: EngineConfig,
    generation: EngineGenerationRequest,
  ): Effect.Effect<EngineSubmission, EngineGatewayError> =>
    Effect.sync((): EngineSubmission => {
      submitted.push(generation);
      return { id: "recorded" };
    }),
});

afterEach((): void => {
  OpenRegistries.splice(0);
});

describe("dispatcher input resolution", (): void => {
  test("materialises every image the admitted job linked", async (): Promise<void> => {
    const registry: MemoryInputRegistry = createMemoryInputRepository([
      createInputImageFixture(TestIdentifier.image),
    ]);
    OpenRegistries.push(registry);
    const job: Job = createJobFixture("resolution-job");
    const images: Readonly<Record<string, string>> = await Effect.runPromise(
      Effect.gen(function* resolveEffect() {
        yield* registry.repository.linkJob(job.id, [TestIdentifier.image]);
        return yield* resolveJobImages(
          job,
          createResolutionDependencies(registry),
        );
      }),
    );
    expect(images).toEqual({ [TestIdentifier.image]: TestImagePayload.hello });
  });

  // The link table is the source of truth, not the request body: a job that
  // linked nothing resolves to nothing, whatever its request happens to name.
  test("resolves nothing for a job that linked no image", async (): Promise<void> => {
    const registry: MemoryInputRegistry = createMemoryInputRepository();
    OpenRegistries.push(registry);
    const images: Readonly<Record<string, string>> = await Effect.runPromise(
      resolveJobImages(
        createJobFixture("unlinked-job"),
        createResolutionDependencies(registry),
      ),
    );
    expect(images).toEqual({});
  });
});

describe("lora binding", (): void => {
  test("binds a selected lora to the path the engine resolves", (): void => {
    const capabilities: EngineCapabilities = createCapabilitiesFixture({
      loras: [{ name: TestIdentifier.lora, path: "loras/detail.safetensors" }],
    });
    const job: Job = {
      ...createJobFixture("lora-job"),
      request: {
        ...JobRequestFixture,
        loras: [{ name: TestIdentifier.lora, weight: 0.8 }],
      },
    };
    const bound: readonly EngineLoraBinding[] = bindJobLoras(job, capabilities);
    expect(bound).toEqual([{ path: "loras/detail.safetensors", weight: 0.8 }]);
  });

  // Admission already checked the name, so reaching here with an unknown one
  // means the engine changed underneath an accepted request. Dropping it is
  // preferable to failing a job the caller composed correctly.
  test("drops a selection the engine no longer offers", (): void => {
    const job: Job = {
      ...createJobFixture("stale-lora-job"),
      request: {
        ...JobRequestFixture,
        loras: [{ name: "removed-since-admission", weight: 1 }],
      },
    };
    expect(bindJobLoras(job, createCapabilitiesFixture())).toEqual([]);
  });
});

describe("input retention", (): void => {
  test("computes a cutoff behind the current instant", async (): Promise<void> => {
    const cutoff: string = await Effect.runPromise(createRetentionCutoff(24));
    expect(Date.parse(cutoff)).toBeLessThan(Date.now());
  });

  test("removes an expired upload and forgets it", async (): Promise<void> => {
    const expired: InputImage = createInputImageFixture(TestIdentifier.image);
    const registry: MemoryInputRegistry = createMemoryInputRepository([
      expired,
    ]);
    OpenRegistries.push(registry);
    await Effect.runPromise(
      collectExpiredInputs(createResolutionDependencies(registry)),
    );
    expect(registry.images.size).toBe(0);
  });

  test("does nothing when no upload has expired", async (): Promise<void> => {
    const registry: MemoryInputRegistry = createMemoryInputRepository();
    OpenRegistries.push(registry);
    await Effect.runPromise(
      collectExpiredInputs(createResolutionDependencies(registry)),
    );
    expect(registry.images.size).toBe(0);
  });

  // A file that cannot be deleted keeps its registry row, so the next pass
  // retries it instead of forgetting a file nothing can reach any more.
  test("keeps the registry row when the file cannot be removed", async (): Promise<void> => {
    const expired: InputImage = createInputImageFixture(TestIdentifier.image);
    const registry: MemoryInputRegistry = createMemoryInputRepository([
      expired,
    ]);
    OpenRegistries.push(registry);
    const dependencies: DispatcherWorkerDependencies = {
      ...createResolutionDependencies(registry),
      inputs: {
        ...createMemoryInputStorage(),
        remove: (): Effect.Effect<void, StorageError> =>
          Effect.fail(new StorageError({ message: "the disk is read-only" })),
      },
    };
    await Effect.runPromise(collectExpiredInputs(dependencies));
    expect(registry.images.size).toBe(1);
  });

  test("contains a registry failure instead of stopping the loop", async (): Promise<void> => {
    const registry: MemoryInputRegistry = createMemoryInputRepository();
    OpenRegistries.push(registry);
    const dependencies: DispatcherWorkerDependencies = {
      ...createResolutionDependencies(registry),
      inputRepository: {
        ...registry.repository,
        listExpired: (): Effect.Effect<readonly InputImage[], DatabaseError> =>
          Effect.fail(new DatabaseError({ message: "database is locked" })),
      },
    };
    const outcome: Exit.Exit<void> = await Effect.runPromise(
      Effect.exit(safeCollectExpiredInputs(dependencies)),
    );
    expect(Exit.isSuccess(outcome)).toBe(true);
  });
});

describe("lora submission", (): void => {
  test("binds the selection against the reserved engine before submitting", async (): Promise<void> => {
    const registry: MemoryInputRegistry = createMemoryInputRepository();
    OpenRegistries.push(registry);
    const submitted: EngineGenerationRequest[] = [];
    const dependencies: DispatcherWorkerDependencies = {
      ...createResolutionDependencies(registry),
      catalog: createStubCatalog(
        createCapabilitiesFixture({
          loras: [
            { name: TestIdentifier.lora, path: "loras/detail.safetensors" },
          ],
        }),
      ),
      gateway: createRecordingGateway(submitted),
    };
    const job: Job = {
      ...createJobFixture("submit-lora-job"),
      request: {
        ...JobRequestFixture,
        loras: [{ name: TestIdentifier.lora, weight: 0.8 }],
      },
    };
    await Effect.runPromise(
      submitGeneration(job, reservationOf(dependencies), {}, dependencies),
    );
    expect(submitted[0]?.loras).toEqual([
      { path: "loras/detail.safetensors", weight: 0.8 },
    ]);
  });

  // A job without loras must not cost an engine round trip just to learn that.
  test("submits without consulting the catalog when nothing is selected", async (): Promise<void> => {
    const registry: MemoryInputRegistry = createMemoryInputRepository();
    OpenRegistries.push(registry);
    const submitted: EngineGenerationRequest[] = [];
    const dependencies: DispatcherWorkerDependencies = {
      ...createResolutionDependencies(registry),
      catalog: {
        ...createStubCatalog(),
        require: (): Effect.Effect<EngineCapabilities, EngineGatewayError> =>
          Effect.die("the catalog must not be consulted"),
      },
      gateway: createRecordingGateway(submitted),
    };
    await Effect.runPromise(
      submitGeneration(
        createJobFixture("submit-plain-job"),
        reservationOf(dependencies),
        {},
        dependencies,
      ),
    );
    expect(submitted[0]?.loras).toEqual([]);
  });
});
