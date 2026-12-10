import type { EngineConfig } from "@app/core/config/config.types";
import type {
  EngineFeature,
  EngineHealth,
  EngineJobStatus,
} from "@app/infrastructure/engine/engine.constants";
import type {
  JobCreateRequest,
  OutputFormatValue,
} from "@app/modules/jobs/job.types";

/**
 * One LoRA an engine can apply.
 *
 * The name is what the public catalog publishes and a request selects; the
 * path is what the engine needs and never leaves the platform, since it
 * describes the engine's filesystem.
 */
interface EngineLora {
  readonly name: string;
  readonly path: string;
}

/** Provider-neutral engine capability contract used by readiness and routing. */
interface EngineCapabilities {
  readonly controlNetModels: readonly string[];
  readonly features: readonly EngineFeatureValue[];
  readonly loras: readonly EngineLora[];
  readonly outputFormats: readonly OutputFormatValue[];
  readonly samplers: readonly string[];
  readonly schedulers: readonly string[];
  readonly supportsImageGeneration: boolean;
  readonly upscalers: readonly string[];
}

/** One LoRA bound to the engine path that will apply it. */
interface EngineLoraBinding {
  readonly path: string;
  readonly weight: number;
}

/**
 * One generation with every reference already resolved.
 *
 * The durable job stores image identifiers and LoRA names; an adapter needs
 * bytes and paths. Resolving them before the adapter is called keeps the
 * adapter a pure translator and the persisted request small.
 */
interface EngineGenerationRequest {
  readonly images: Readonly<Record<string, string>>;
  readonly job: JobCreateRequest;
  readonly loras: readonly EngineLoraBinding[];
}

/** One provider-neutral generated image returned by an inference engine. */
interface EngineImageResult {
  readonly base64: string;
  readonly index: number;
}

/** Provider-neutral completed image generation result. */
interface EngineImageResultSet {
  readonly images: readonly EngineImageResult[];
  readonly outputFormat: OutputFormatValue;
}

/** Provider-neutral structured inference failure. */
interface EngineJobError {
  readonly code: string;
  readonly message: string;
}

/** Provider-neutral asynchronous inference job representation. */
interface EngineJobProgress {
  readonly completed: number;
  readonly total: number;
}

/** Provider-neutral asynchronous engine job. */
interface EngineJob {
  readonly error: EngineJobError | null;
  readonly id: string;
  readonly progress?: EngineJobProgress;
  readonly result: EngineImageResultSet | null;
  readonly status: EngineJobStatusValue;
}

/** Minimal provider-neutral submission acknowledgement. */
interface EngineSubmission {
  readonly id: string;
}

/** Engine capability literal union. */
type EngineFeatureValue = (typeof EngineFeature)[keyof typeof EngineFeature];

/** Scheduler health literal union. */
type EngineHealthValue = (typeof EngineHealth)[keyof typeof EngineHealth];

/** Provider-neutral asynchronous job literal union. */
type EngineJobStatusValue =
  (typeof EngineJobStatus)[keyof typeof EngineJobStatus];

/** Mutable scheduler state for one engine instance. */
interface EngineRuntimeState {
  readonly consecutiveFailures: number;
  readonly health: EngineHealthValue;
  readonly openUntilEpochMs: number;
  readonly running: number;
}

/** Read-only public engine information. */
interface EngineView {
  readonly backend: EngineConfig["backend"];
  readonly health: EngineHealthValue;
  readonly id: string;
  readonly maxConcurrent: number;
  readonly models: readonly string[];
  readonly provider: EngineConfig["provider"];
  readonly running: number;
}

/** Capacity reservation returned atomically by the scheduler. */
interface EngineReservation {
  readonly engine: EngineConfig;
}

export type {
  EngineCapabilities,
  EngineFeatureValue,
  EngineGenerationRequest,
  EngineHealthValue,
  EngineImageResult,
  EngineImageResultSet,
  EngineJob,
  EngineJobError,
  EngineJobProgress,
  EngineJobStatusValue,
  EngineLora,
  EngineLoraBinding,
  EngineReservation,
  EngineRuntimeState,
  EngineSubmission,
  EngineView,
};
