import type { PlatformConfig } from "@app/core/config/config.types";
import { createRateLimiter } from "@app/core/security/rate-limit.service";
import type { RateLimiterShape } from "@app/core/security/security.interface";
import type { DatabaseServiceShape } from "@app/infrastructure/database/database.types";
import { createJobRepository } from "@app/infrastructure/database/repository/jobs/job-repository.service";
import type { InputImage } from "@app/modules/images/image.types";
import type {
  JobRepositoryShape,
  JobServiceDependencies,
  JobServiceShape,
} from "@app/modules/jobs/job.interface";
import { createJobService } from "@app/modules/jobs/job.service";
import type { ModelServiceShape } from "@app/modules/models/model.interface";
import { createStubModelService } from "@test/fixtures/engine.fixture";
import {
  createMemoryInputRepository,
  type MemoryInputRegistry,
} from "@test/fixtures/input.fixture";
import {
  createTestDatabase,
  TestCallback,
} from "@test/fixtures/platform.fixture";
import { Effect } from "effect";

/** One job service plus everything a scenario needs to inspect it. */
interface JobServiceFixture {
  readonly database: DatabaseServiceShape;
  readonly dependencies: JobServiceDependencies;
  readonly registry: MemoryInputRegistry;
  readonly repository: JobRepositoryShape;
  readonly service: JobServiceShape;
}

/** Knobs a scenario uses to shape the service it drives. */
interface JobServiceOptions {
  readonly images?: readonly InputImage[];
  readonly models?: ModelServiceShape;
}

/**
 * Builds one job service over a migrated in-memory database.
 *
 * @param {PlatformConfig} config - Test platform configuration.
 * @param {JobServiceOptions} options - Scenario-specific behaviour.
 * @returns {Effect.Effect<JobServiceFixture>} Service and the state behind it.
 */
const createJobServiceFixture = (
  config: PlatformConfig,
  options: JobServiceOptions = {},
): Effect.Effect<JobServiceFixture> =>
  Effect.gen(function* createJobServiceFixtureEffect() {
    const database: DatabaseServiceShape = createTestDatabase();
    const repository: JobRepositoryShape = createJobRepository(
      database.database,
      TestCallback.publicBaseUrl,
    );
    const registry: MemoryInputRegistry = createMemoryInputRepository(
      options.images ?? [],
    );
    const rateLimiter: RateLimiterShape = yield* createRateLimiter(
      config.rateLimit,
    );
    const dependencies: JobServiceDependencies = {
      config,
      inputs: registry.repository,
      models: options.models ?? createStubModelService(),
      rateLimiter,
      repository,
    };
    return {
      database,
      dependencies,
      registry,
      repository,
      service: createJobService(dependencies),
    };
  });

export type { JobServiceFixture, JobServiceOptions };
export { createJobServiceFixture };
