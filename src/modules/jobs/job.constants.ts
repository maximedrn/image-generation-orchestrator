import { CapabilityWord } from "@app/core/capability/capability.constants";
import { LifecycleState } from "@app/core/lifecycle/lifecycle.constants";

/**
 * What became of one submission.
 *
 * A place in the queue and a full queue were the only two outcomes before an
 * idempotency key existed. A replay and a conflict are two more, and neither of
 * them is "no room" -- so the answer is a tagged value rather than a boolean
 * that would have to mean four things.
 */
const AdmissionKind = {
  accepted: "accepted",
  conflicted: "conflicted",
  full: "full",
  replayed: "replayed",
} as const;

/** Job statuses persisted by the platform. */
const JobStatus = {
  cancelled: LifecycleState.cancelled,
  failed: LifecycleState.failed,
  queued: LifecycleState.queued,
  running: LifecycleState.running,
  succeeded: LifecycleState.succeeded,
} as const;

/**
 * What a request conditions the generation on, which decides its image inputs.
 *
 * Only the image inputs discriminate: LoRAs, ControlNet, IP-Adapter, reference
 * images and hires are orthogonal and combine freely with any of these three.
 */
const JobMode = {
  imageToImage: CapabilityWord.imageToImage,
  inpaint: CapabilityWord.inpaint,
  textToImage: CapabilityWord.textToImage,
} as const;

/** Supported image output formats. */
const OutputFormat = {
  jpeg: "jpeg",
  png: "png",
  webp: "webp",
} as const;

/** Conservative public schema boundaries independent of deployment limits. */
const JobSchemaLimits = {
  cfgScaleMax: 64,
  cfgScaleMin: 0,
  clipSkipMax: 12,
  clipSkipMin: 0,
  countMax: 128,
  countMin: 1,
  dimensionMax: 8192,
  dimensionMin: 64,
  etaMax: 1,
  etaMin: 0,
  guidanceMax: 64,
  guidanceMin: 0,
  hiresScaleMax: 8,
  hiresScaleMin: 1,
  loraCountMax: 64,
  loraWeightMax: 8,
  loraWeightMin: -8,
  referenceImageCountMax: 16,
  stepsMax: 10_000,
  stepsMin: 1,
  strengthMax: 1,
  strengthMin: 0,
} as const;

/** Stable durable error codes written by queue recovery. */
const JobErrorCode = {
  leaseExpired: "LEASE_EXPIRED",
} as const;

/** Stable durable error messages written by queue recovery. */
const JobErrorMessage = {
  leaseExpiredMaxAttempts: "job lease expired after maximum attempts",
} as const;

/** Stable configuration limit identifiers exposed in typed validation errors. */
const JobLimitName = {
  batch: "maxBatch",
  cost: "maxJobCost",
  dimensions: "dimensions",
  imageBytes: "maxImageBytes",
  inputBytes: "maxInputBytes",
  inputPixels: "maxInputPixels",
  loras: "maxLoras",
  pixels: "maxPixels",
  referenceImages: "maxReferenceImages",
  steps: "maxSteps",
} as const;

/** Stable caller-facing job failure code. */
const JobPublicErrorCode = {
  generationFailed: "GENERATION_FAILED",
} as const;

/** Safe caller-facing job messages. */
const JobMessage = {
  alreadyTerminal: "job is already terminal",
  batchExceeded: "requested image count exceeds the configured limit",
  capabilitiesUnknown:
    "no engine serving this model has reported its capabilities yet",
  costExceeded: "requested generation cost exceeds the configured limit",
  dimensionsExceeded: "requested dimensions exceed",
  generationFailed: "image generation failed",
  idempotencyConflict:
    "This Idempotency-Key was already used for a different request. " +
    "Reuse the key only to retry the identical submission.",
  inputBytesExceeded: "normalized request exceeds the configured input limit",
  inputPixelsExceeded: "input image exceeds the configured pixel limit",
  invalidRequest: "invalid generation request",
  loraCountExceeded: "requested LoRA count exceeds the configured limit",
  maskSizeMismatch: "mask dimensions must match the input image",
  modelNotAssigned: "model is not assigned to any engine",
  pixelsExceeded: "requested pixel count exceeds the configured limit",
  queueFull: "generation queue is full",
  referenceImagesExceeded:
    "requested reference image count exceeds the configured limit",
  stepsExceeded: "requested sampling steps exceed the configured limit",
  unknownImage: "unknown image",
  unknownLora: "model does not offer LoRA",
  unknownModel: "unknown model",
  unknownSampler: "model does not offer sampler",
  unknownScheduler: "model does not offer scheduler",
  unknownUpscaler: "model does not offer upscaler",
  unsupportedFeature: "model does not support",
} as const;

/** Admission-control bounds shared by the queue and the rate limiter. */
const JobAdmission = {
  minimumRetryAfterSeconds: 1,
} as const;

/**
 * Values the platform substitutes when a caller omits an optional field.
 *
 * Only for fields whose absence the platform cannot leave to the engine: the
 * hires scale decides the admission cost, so it has to be decided here and sent
 * explicitly rather than inferred twice.
 */
const JobDefault = {
  hiresScale: 2,
} as const;

/** Result media type mapping used by local storage. */
const OutputMimeType = {
  jpeg: "image/jpeg",
  png: "image/png",
  webp: "image/webp",
} as const;

/** Result file extension mapping used by local storage. */
const OutputExtension = {
  jpeg: "jpg",
  png: "png",
  webp: "webp",
} as const;

export {
  AdmissionKind,
  JobAdmission,
  JobDefault,
  JobErrorCode,
  JobErrorMessage,
  JobLimitName,
  JobMessage,
  JobMode,
  JobPublicErrorCode,
  JobSchemaLimits,
  JobStatus,
  OutputExtension,
  OutputFormat,
  OutputMimeType,
};
