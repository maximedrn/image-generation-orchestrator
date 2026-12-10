import { CapabilityWord } from "@app/core/capability/capability.constants";
import { LifecycleState } from "@app/core/lifecycle/lifecycle.constants";

/** Scheduler-visible engine health states. */
const EngineHealth = {
  degraded: "degraded",
  healthy: "healthy",
  offline: "offline",
} as const;

/** Provider-neutral capabilities an engine reports about its loaded weights. */
const EngineFeature = {
  controlNet: CapabilityWord.controlNet,
  hires: CapabilityWord.hires,
  imageToImage: CapabilityWord.imageToImage,
  inpaint: CapabilityWord.inpaint,
  ipAdapter: CapabilityWord.ipAdapter,
  lora: CapabilityWord.lora,
  multiControlNet: CapabilityWord.multiControlNet,
  referenceImages: CapabilityWord.referenceImages,
} as const;

/** Provider-neutral asynchronous engine job states. */
const EngineJobStatus = {
  cancelled: LifecycleState.cancelled,
  failed: LifecycleState.failed,
  queued: LifecycleState.queued,
  running: LifecycleState.running,
  succeeded: LifecycleState.succeeded,
} as const;

/** Numeric engine constants kept out of orchestration code. */
const EngineNumeric = {
  defaultSeed: -1,
  zeroRunning: 0,
} as const;

/** Operator-facing engine routing messages. */
const EngineMessage = {
  featureMismatch:
    "engine does not report every capability its models declare, so requests " +
    "using the missing ones will be rejected by the engine",
  noAdapter: "no engine adapter registered for provider",
} as const;

export {
  EngineFeature,
  EngineHealth,
  EngineJobStatus,
  EngineMessage,
  EngineNumeric,
};
