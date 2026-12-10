import { LifecycleState } from "@app/core/lifecycle/lifecycle.constants";

/** stable-diffusion.cpp native API paths. */
const StableDiffusionEndpoint = {
  capabilities: "/sdcpp/v1/capabilities",
  imageGeneration: "/sdcpp/v1/img_gen",
  imageGuides: "/sdcpp/v1/image_guides",
  jobs: "/sdcpp/v1/jobs",
} as const;

/** stable-diffusion.cpp native job sub-path segments. */
const StableDiffusionJobAction = {
  cancel: "cancel",
} as const;

/** stable-diffusion.cpp native asynchronous job kind consumed by the adapter. */
const StableDiffusionJobKind = {
  imageGeneration: "img_gen",
} as const;

/**
 * Native feature flags the capability probe reports per mode.
 *
 * The engine names each capability after the request field that uses it, so
 * these double as the field names the request mapping emits.
 */
const StableDiffusionFeature = {
  controlImage: "control_image",
  controlImages: "control_images",
  hires: "hires",
  initImage: "init_image",
  ipAdapterImage: "ip_adapter_image",
  lora: "lora",
  maskImage: "mask_image",
  refImages: "ref_images",
} as const;

/** stable-diffusion.cpp native asynchronous job states. */
const StableDiffusionJobStatus = {
  cancelled: LifecycleState.cancelled,
  completed: LifecycleState.completed,
  failed: LifecycleState.failed,
  generating: LifecycleState.generating,
  queued: LifecycleState.queued,
} as const;

/** HTTP constants isolated inside the stable-diffusion.cpp adapter. */
const StableDiffusionHttp = {
  accepted: 202,
  conflict: 409,
  contentTypeJson: "application/json",
  gone: 410,
  headerContentType: "content-type",
  maxLoggedBodyLength: 500,
  methodGet: "GET",
  methodPost: "POST",
  notFound: 404,
  ok: 200,
} as const;

/** Operator-facing messages emitted by the stable-diffusion.cpp adapter. */
const StableDiffusionMessage = {
  busy: "engine cannot honour the request yet",
  jobNotFound: "engine no longer knows this remote job",
  missingControlImages: "could not resolve every ControlNet image",
  rejected: "engine rejected request with HTTP",
  requestFailed: "engine request failed",
  schemaViolation: "engine response violates the expected schema",
} as const;

export {
  StableDiffusionEndpoint,
  StableDiffusionFeature,
  StableDiffusionHttp,
  StableDiffusionJobAction,
  StableDiffusionJobKind,
  StableDiffusionJobStatus,
  StableDiffusionMessage,
};
