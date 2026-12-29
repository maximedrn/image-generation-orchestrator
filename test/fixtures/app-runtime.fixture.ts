import type {
  EngineConfig,
  PlatformConfig,
} from "@app/core/config/config.types";
import { createAppRuntime } from "@app/core/runtime/runtime.factory";
import type { AppRuntime } from "@app/core/runtime/runtime.types";
import {
  EngineFeature,
  EngineJobStatus,
} from "@app/infrastructure/engine/engine.constants";
import type {
  EngineGatewayError,
  EngineGatewayShape,
} from "@app/infrastructure/engine/engine.interface";
import { EngineGateway } from "@app/infrastructure/engine/engine.service";
import type {
  EngineCapabilities,
  EngineFeatureValue,
  EngineJob,
  EngineLora,
  EngineSubmission,
} from "@app/infrastructure/engine/engine.types";
import { OutputFormat } from "@app/modules/jobs/job.constants";
import type { OutputFormatValue } from "@app/modules/jobs/job.types";
import {
  createPlatformConfigFixture,
  TestIdentifier,
} from "@test/fixtures/platform.fixture";
import {
  TestImagePayload,
  TestRemoteJobId,
  TestTempRoot,
} from "@test/fixtures/test.constants";
import { Effect, Layer, Stream } from "effect";

/** Remote identifier the fake engine hands back for every submission. */
const FakeRemoteJobId: string = TestRemoteJobId.endToEnd;

/** Engine behaviour a scenario needs from the fake inference backend. */
interface EngineBehaviour {
  /** Leaves capability probes pending until they are interrupted. */
  readonly capabilitiesHang?: boolean;
  /** LoRAs advertised by the capabilities probe. */
  readonly loras?: readonly EngineLora[];
  /** Formats advertised by the capabilities probe. */
  readonly outputFormats?: readonly OutputFormatValue[];
  /** Samplers advertised by the capabilities probe. */
  readonly samplers?: readonly string[];
  /** Whether the engine claims to support image generation at all. */
  readonly supportsImageGeneration?: boolean;
}

/** Capabilities the fake engine reports unless a scenario narrows them. */
const FakeEngineFeatures: readonly EngineFeatureValue[] = [
  EngineFeature.multiControlNet,
  EngineFeature.hires,
  EngineFeature.imageToImage,
  EngineFeature.inpaint,
  EngineFeature.ipAdapter,
  EngineFeature.lora,
  EngineFeature.referenceImages,
];

/** One disposable application runtime plus everything a test needs to drive it. */
interface RuntimeHarness {
  readonly config: PlatformConfig;
  readonly dispose: () => Promise<void>;
  readonly runtime: AppRuntime;
  readonly storageRoot: string;
}

/**
 * Builds a fake provider adapter so no real engine is ever contacted.
 *
 * @param {EngineBehaviour} behaviour - Capabilities the fake engine reports.
 * @returns {Layer.Layer<EngineGateway>} Fully provided gateway layer.
 */
const createFakeGatewayLayer = (
  behaviour: EngineBehaviour,
): Layer.Layer<EngineGateway> => {
  const terminalJob: EngineJob = {
    error: null,
    id: FakeRemoteJobId,
    result: {
      images: [{ base64: TestImagePayload.short, index: 0 }],
      outputFormat: OutputFormat.png,
    },
    status: EngineJobStatus.succeeded,
  };
  const gateway: EngineGatewayShape = {
    cancel: (): Effect.Effect<EngineJob, EngineGatewayError> =>
      Effect.succeed({ ...terminalJob, status: EngineJobStatus.cancelled }),
    capabilities: (): Effect.Effect<EngineCapabilities, EngineGatewayError> =>
      behaviour.capabilitiesHang
        ? Effect.never
        : Effect.succeed({
            controlNetModels: [TestIdentifier.controlNet],
            features: FakeEngineFeatures,
            loras: behaviour.loras ?? [
              {
                name: TestIdentifier.lora,
                path: "loras/detail-tweaker.safetensors",
              },
            ],
            outputFormats: [...(behaviour.outputFormats ?? [OutputFormat.png])],
            samplers: behaviour.samplers ?? [],
            schedulers: [],
            supportsImageGeneration: behaviour.supportsImageGeneration ?? true,
            upscalers: [],
          }),
    /**
     * Supplies the simulated engine stream.
     * @return {Stream.Stream<EngineJob, EngineGatewayError>} Fixture updates.
     */
    observe: () => Stream.empty,
    poll: (): Effect.Effect<EngineJob, EngineGatewayError> =>
      Effect.succeed(terminalJob),
    submit: (): Effect.Effect<EngineSubmission, EngineGatewayError> =>
      Effect.succeed({ id: FakeRemoteJobId }),
  };
  return Layer.succeed(EngineGateway, gateway as EngineGateway);
};

/** Knobs a scenario uses to shape its runtime. */
interface RuntimeOptions {
  readonly engine?: EngineBehaviour;
  readonly engineUrl?: string;
  /** Left at zero so the background dispatcher never claims a queued job. */
  readonly maxRunningJobs?: number;
  readonly pollIntervalMs?: number;
}

/**
 * Builds one real application runtime over a disposable storage directory.
 *
 * Every port is the production implementation except the engine gateway, so
 * the database, repository, storage and job services are exercised for real.
 *
 * @param {RuntimeOptions} options - Scenario-specific behaviour.
 * @returns {RuntimeHarness} Runtime plus its disposal hook.
 */
const createRuntimeHarness = (options: RuntimeOptions = {}): RuntimeHarness => {
  const storageRoot: string = `${TestTempRoot}/platform-e2e-${crypto.randomUUID()}`;
  const base: PlatformConfig = createPlatformConfigFixture(storageRoot);
  const engines: readonly EngineConfig[] = base.engines.map(
    (engine: EngineConfig): EngineConfig => ({
      ...engine,
      url: options.engineUrl ?? engine.url,
    }),
  );
  const config: PlatformConfig = {
    ...base,
    engines,
    queue: {
      ...base.queue,
      maxRunningJobs: options.maxRunningJobs ?? 0,
      pollIntervalMs: options.pollIntervalMs ?? 5,
      recoveryIntervalSeconds: 60,
    },
  };
  const runtime: AppRuntime = createAppRuntime(config, {
    engineGateway: createFakeGatewayLayer(options.engine ?? {}),
  });
  return {
    config,
    dispose: (): Promise<void> => runtime.dispose(),
    runtime,
    storageRoot,
  };
};

export type { EngineBehaviour, RuntimeHarness };
export {
  createFakeGatewayLayer,
  createRuntimeHarness,
  FakeEngineFeatures,
  FakeRemoteJobId,
};
