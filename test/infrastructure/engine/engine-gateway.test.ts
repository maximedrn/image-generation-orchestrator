import { describe, expect, test } from "bun:test";
import type {
  EngineConfig,
  PlatformConfig,
} from "@app/core/config/config.types";
import { ErrorTag } from "@app/core/errors/error.constants";
import { EngineJobStatus } from "@app/infrastructure/engine/engine.constants";
import { createEngineGatewayRouter } from "@app/infrastructure/engine/engine.factory";
import type {
  EngineGatewayError,
  EngineGatewayShape,
} from "@app/infrastructure/engine/engine.interface";
import type {
  EngineCapabilities,
  EngineGenerationRequest,
  EngineJob,
  EngineSubmission,
} from "@app/infrastructure/engine/engine.types";
import { StableDiffusionJobAction } from "@app/infrastructure/engine/stable-diffusion/protocol/native.constants";
import { stableDiffusionJobPath } from "@app/infrastructure/engine/stable-diffusion/stable-diffusion.service";
import {
  createCapabilitiesFixture,
  createGenerationFixture,
} from "@test/fixtures/engine.fixture";
import {
  createPlatformConfigFixture,
  getFirstEngineFixture,
  JobRequestFixture,
} from "@test/fixtures/platform.fixture";
import { TestRemoteJobId, TestTempRoot } from "@test/fixtures/test.constants";
import { Chunk, Effect, Either, Stream } from "effect";

/** Deterministic provider-neutral gateway used to test adapter routing. */
const FakeGateway: EngineGatewayShape = {
  cancel: (
    _engine: EngineConfig,
    remoteJobId: string,
  ): Effect.Effect<EngineJob> =>
    Effect.succeed({
      error: null,
      id: remoteJobId,
      result: null,
      status: EngineJobStatus.cancelled,
    }),
  capabilities: (_engine: EngineConfig): Effect.Effect<EngineCapabilities> =>
    Effect.succeed(createCapabilitiesFixture()),
  /**
   * Supplies the simulated engine stream.
   * @param {EngineConfig} _engine - Engine chosen by the router.
   * @param {string} remoteJobId - Job chosen by the router.
   * @return {Stream.Stream<EngineJob, EngineGatewayError>} Fixture updates.
   */
  observe: (
    _engine: EngineConfig,
    remoteJobId: string,
  ): Stream.Stream<EngineJob, EngineGatewayError> =>
    Stream.succeed({
      error: null,
      id: remoteJobId,
      result: null,
      status: EngineJobStatus.running,
    }),
  poll: (
    _engine: EngineConfig,
    remoteJobId: string,
  ): Effect.Effect<EngineJob> =>
    Effect.succeed({
      error: null,
      id: remoteJobId,
      result: null,
      status: EngineJobStatus.running,
    }),
  submit: (
    _engine: EngineConfig,
    _generation: EngineGenerationRequest,
  ): Effect.Effect<EngineSubmission> =>
    Effect.succeed({ id: TestRemoteJobId.router }),
};

describe("engine gateway router", (): void => {
  test("encodes native job identifiers before path interpolation", (): void => {
    const path: string = stableDiffusionJobPath(
      "job/with space",
      StableDiffusionJobAction.cancel,
    );
    expect(path).toBe("/sdcpp/v1/jobs/job%2Fwith%20space/cancel");
  });
  test("routes an engine to its registered provider adapter", async (): Promise<void> => {
    const config: PlatformConfig = createPlatformConfigFixture(
      `${TestTempRoot}/engine-router`,
    );
    const engine: EngineConfig = getFirstEngineFixture(config);
    const gateway: EngineGatewayShape = createEngineGatewayRouter({
      [engine.provider]: FakeGateway,
    });
    const submission: EngineSubmission = await Effect.runPromise(
      gateway.submit(engine, createGenerationFixture()),
    );
    expect(submission.id).toBe(TestRemoteJobId.router);
    await expect(
      Effect.runPromise(gateway.capabilities(engine)),
    ).resolves.toEqual(createCapabilitiesFixture());
    await expect(
      Effect.runPromise(gateway.poll(engine, submission.id, JobRequestFixture)),
    ).resolves.toMatchObject({
      id: submission.id,
      status: EngineJobStatus.running,
    });
    await expect(
      Effect.runPromise(gateway.cancel(engine, submission.id)),
    ).resolves.toMatchObject({
      id: submission.id,
      status: EngineJobStatus.cancelled,
    });

    const observed: Chunk.Chunk<EngineJob> = await Effect.runPromise(
      gateway
        .observe(engine, submission.id, JobRequestFixture)
        .pipe(Stream.runCollect),
    );
    expect(Chunk.toReadonlyArray(observed)).toEqual([
      {
        error: null,
        id: submission.id,
        result: null,
        status: EngineJobStatus.running,
      },
    ]);
  });

  test("fails explicitly when no adapter is registered", async (): Promise<void> => {
    const config: PlatformConfig = createPlatformConfigFixture(
      `${TestTempRoot}/engine-router-missing`,
    );
    const engine: EngineConfig = getFirstEngineFixture(config);
    const gateway: EngineGatewayShape = createEngineGatewayRouter({});
    const result: Either.Either<EngineSubmission, EngineGatewayError> =
      await Effect.runPromise(
        Effect.either(gateway.submit(engine, createGenerationFixture())),
      );
    expect(Either.isLeft(result)).toBe(true);
    if (Either.isLeft(result)) {
      expect(result.left._tag).toBe(ErrorTag.engineProtocol);
    }
  });
});
