import { Database } from "bun:sqlite";
import {
  AuthMode,
  EngineBackend,
  EngineProvider,
  ModelFeature,
} from "@app/core/config/config.constants";
import type {
  EngineConfig,
  ModelFeatureValue,
  PlatformConfig,
} from "@app/core/config/config.types";
import { DatabaseSettings } from "@app/infrastructure/database/database.constants";
import * as schema from "@app/infrastructure/database/database.schema";
import type {
  DatabaseServiceShape,
  PlatformDatabase,
} from "@app/infrastructure/database/database.types";
import type { InputImage } from "@app/modules/images/image.types";
import {
  JobStatus,
  OutputFormat,
  OutputMimeType,
} from "@app/modules/jobs/job.constants";
import type { Job, JobCreateRequest } from "@app/modules/jobs/job.types";
import { TestInstant, TestTempRoot } from "@test/fixtures/test.constants";
import { drizzle } from "drizzle-orm/bun-sqlite";
import { migrate } from "drizzle-orm/bun-sqlite/migrator";
import { Option } from "effect";

/** Callback settings every test that exercises delivery shares. */
const TestCallback = {
  allowedUrls: ["https://93.184.216.34/hook"],
  allowInsecure: true,
  allowPrivateHosts: false,
  keyId: "v1",
  maxAttempts: 3,
  pollIntervalMs: 50,
  publicBaseUrl: "https://results.test",
  retryBackoffSeconds: 1,
  secret: "test-callback-secret",
  timeoutSeconds: 1,
} as const;

/** Canonical identifiers shared by every deterministic test. */
const TestIdentifier = {
  controlNet: "openpose",
  engine: "engine-a",
  image: "img_00000000-0000-4000-8000-000000000001",
  lora: "detail-tweaker",
  mask: "img_00000000-0000-4000-8000-000000000002",
  model: "default",
  remoteJob: "remote-existing",
} as const;

/** Every capability the fixture model declares, so a suite can use any of them. */
const TestModelFeatures: readonly ModelFeatureValue[] = [
  ModelFeature.multiControlNet,
  ModelFeature.hires,
  ModelFeature.imageToImage,
  ModelFeature.inpaint,
  ModelFeature.ipAdapter,
  ModelFeature.lora,
  ModelFeature.referenceImages,
];

/** Stable request fixture reused across unit and integration tests. */
const JobRequestFixture: JobCreateRequest = {
  cfgScale: 7,
  count: 1,
  height: 512,
  model: TestIdentifier.model,
  outputFormat: OutputFormat.png,
  prompt: "a typed test image",
  seed: 42,
  steps: 20,
  width: 512,
};

/**
 * Creates one deterministic uploaded-image fixture.
 *
 * @param {string} id - Upload identifier.
 * @returns {InputImage} Registered upload with square dimensions.
 */
const createInputImageFixture = (id: string): InputImage => ({
  createdAt: TestInstant.created,
  height: 512,
  id,
  mimeType: OutputMimeType.png,
  path: `${TestTempRoot}/${id}.png`,
  sha256: "sha",
  sizeBytes: 8,
  width: 512,
});

/**
 * Creates a complete valid configuration with an overridable storage root.
 *
 * @param {string} storageRoot - Test storage path.
 * @returns {PlatformConfig} Complete immutable configuration fixture.
 */
const createPlatformConfigFixture = (storageRoot: string): PlatformConfig => ({
  callbacks: TestCallback,
  catalog: { refreshSeconds: 3600 },
  engines: [
    {
      backend: EngineBackend.cpu,
      circuitBreaker: { cooldownSeconds: 30, failureThreshold: 3 },
      id: TestIdentifier.engine,
      maxConcurrent: 1,
      models: [TestIdentifier.model],
      provider: EngineProvider.stableDiffusionCpp,
      requestTimeoutSeconds: 1,
      url: "http://127.0.0.1:18080",
    },
  ],
  limits: {
    maxBatch: 4,
    maxHeight: 2048,
    maxImageBytes: 16_777_216,
    maxInputBytes: 65_536,
    maxInputPixels: 4_194_304,
    maxJobCost: 134_217_728,
    maxLoras: 8,
    maxPixels: 4_194_304,
    maxReferenceImages: 4,
    maxSteps: 80,
    maxWidth: 2048,
  },
  modelSource: { directory: "./models", downloads: [] },
  models: {
    [TestIdentifier.model]: {
      features: TestModelFeatures,
      maxHeight: 2048,
      maxWidth: 2048,
    },
  },
  queue: {
    leaseSeconds: 120,
    maxAttempts: 3,
    maxQueuedJobs: 100,
    maxRunningJobs: 1,
    pollIntervalMs: 50,
    recoveryIntervalSeconds: 1,
  },
  rateLimit: { maxRequests: 10, maxTrackedClients: 100, windowSeconds: 60 },
  security: { apiKey: "test-secret", auth: AuthMode.bearer },
  server: {
    bodyLimitBytes: 1_048_576,
    host: "127.0.0.1",
    port: 3000,
    trustProxy: false,
  },
  storage: { inputRetentionHours: 24, root: storageRoot },
});

/**
 * Creates one deterministic queued job fixture.
 *
 * @param {string} id - Durable job identifier.
 * @returns {Job} Queued test job.
 */
const createJobFixture = (id: string): Job => {
  const timestamp: string = TestInstant.created;
  return {
    attempt: 0,
    cancelRequested: false,
    cost: 5_242_880,
    createdAt: timestamp,
    id,
    progressSequence: 0,
    request: JobRequestFixture,
    status: JobStatus.queued,
    updatedAt: timestamp,
  };
};

/**
 * Reads the first engine from a fixture configuration without unsafe assertions.
 *
 * @param {PlatformConfig} config - Complete test configuration.
 * @returns {EngineConfig} Required first engine fixture.
 */
const getFirstEngineFixture = (config: PlatformConfig): EngineConfig => {
  const engineOption: Option.Option<EngineConfig> = Option.fromNullable(
    config.engines[0],
  );
  if (Option.isNone(engineOption)) {
    throw new Error("platform fixture must contain at least one engine");
  }
  return engineOption.value;
};

/**
 * Creates one migrated in-memory database for repository-level tests.
 *
 * @returns {DatabaseServiceShape} Migrated database and its raw client.
 */
const createTestDatabase = (): DatabaseServiceShape => {
  const client: Database = new Database(":memory:", { strict: true });
  const database: PlatformDatabase = drizzle({ client, schema });
  migrate(database, { migrationsFolder: DatabaseSettings.migrationsFolder });
  return { client, database };
};

/** Root obstructed by a regular file, portable across platforms. */
interface BlockedStorageRoot {
  readonly blocker: Bun.BunFile;
  readonly root: string;
}

/** Names for the temporary obstruction and its requested child path. */
const BlockedStorage = {
  child: "storage",
  contents: "file blocking a storage directory",
  marker: "platform-blocker-",
  pathSeparator: "/",
} as const;

/**
 * Creates a regular file where a storage parent directory is required.
 * @return {Promise<BlockedStorageRoot>} A path and its cleanup handle.
 */
const createBlockedStorageRoot = async (): Promise<BlockedStorageRoot> => {
  const parent: string = [
    TestTempRoot,
    BlockedStorage.marker + crypto.randomUUID(),
  ].join(BlockedStorage.pathSeparator);
  const blocker: Bun.BunFile = Bun.file(parent);
  await Bun.write(blocker, BlockedStorage.contents);
  return {
    blocker,
    root: [parent, BlockedStorage.child].join(BlockedStorage.pathSeparator),
  };
};

export type { BlockedStorageRoot };

export {
  createBlockedStorageRoot,
  createInputImageFixture,
  createJobFixture,
  createPlatformConfigFixture,
  createTestDatabase,
  getFirstEngineFixture,
  JobRequestFixture,
  TestCallback,
  TestIdentifier,
  TestModelFeatures,
};
