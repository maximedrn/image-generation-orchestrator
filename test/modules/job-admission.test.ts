import { afterEach, describe, expect, test } from "bun:test";
import type { PlatformConfig } from "@app/core/config/config.types";
import { ErrorTag } from "@app/core/errors/error.constants";
import type { DatabaseServiceShape } from "@app/infrastructure/database/database.types";
import type { JobServiceError } from "@app/modules/jobs/job.interface";
import type { JobResponse } from "@app/modules/jobs/job.types";
import {
  createJobServiceFixture,
  type JobServiceFixture,
} from "@test/fixtures/job-service.fixture";
import {
  createPlatformConfigFixture,
  JobRequestFixture,
} from "@test/fixtures/platform.fixture";
import { TestTempRoot } from "@test/fixtures/test.constants";
import { Effect, Either } from "effect";

/** Databases opened by the running test. */
const OpenDatabases: DatabaseServiceShape[] = [];

afterEach((): void => {
  for (const database of OpenDatabases.splice(0)) database.client.close();
});

describe("job admission under a saturated queue", (): void => {
  test("rejects with a retry hint once the queue is full", async (): Promise<void> => {
    const base: PlatformConfig = createPlatformConfigFixture(
      `${TestTempRoot}/queue-full`,
    );
    const config: PlatformConfig = {
      ...base,
      queue: { ...base.queue, maxQueuedJobs: 0, pollIntervalMs: 2500 },
    };
    const outcome: Either.Either<JobResponse, JobServiceError> =
      await Effect.runPromise(
        Effect.gen(function* queueFullEffect() {
          const fixture: JobServiceFixture =
            yield* createJobServiceFixture(config);
          OpenDatabases.push(fixture.database);
          return yield* Effect.either(
            fixture.service.submit(JobRequestFixture, "client-full"),
          );
        }),
      );
    expect(Either.isLeft(outcome)).toBe(true);
    if (Either.isLeft(outcome)) {
      expect(outcome.left._tag).toBe(ErrorTag.queueFull);
      // The retry hint is derived from the poll interval, never below one second.
      expect(
        "retryAfterSeconds" in outcome.left
          ? outcome.left.retryAfterSeconds
          : 0,
      ).toBe(3);
    }
  });
});
