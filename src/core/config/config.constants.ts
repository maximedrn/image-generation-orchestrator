import { CapabilityWord } from "@app/core/capability/capability.constants";

/** Environment variables read directly by the configuration loader. */
const ConfigEnvironment = {
  apiKey: "PLATFORM_API_KEY",
  // Absent means this deployment signs nothing, which is why it has no
  // validation: the platform runs perfectly well without callbacks, and a
  // submission that asks for one is refused at the boundary instead.
  callbackSecret: "PLATFORM_CALLBACK_SECRET",
  callbackUrl: "PLATFORM_CALLBACK_URL",
  configPath: "PLATFORM_CONFIG",
  engineArgumentFile: "ENGINE_ARGUMENT_FILE",
  engineBackend: "ENGINE_BACKEND",
  engineUrl: "ENGINE_URL",
  modelDirectory: "MODEL_DIRECTORY",
  port: "PLATFORM_PORT",
} as const;

/** Fallback values applied when the environment does not override the file. */
const ConfigDefaults = {
  modelDirectory: "./config/models",
  path: "config/config.yaml",
} as const;

/** Cross-field invariants that the structural schema cannot express. */
const ConfigInvariants = {
  minimumEngineCount: 1,
} as const;

/**
 * Schema-level configuration bounds protecting accidental pathological values.
 */
const ConfigSchemaLimits = {
  bodyBytesMax: 64 * 1024 * 1024,
  bodyBytesMin: 1024,
  catalogRefreshSecondsMax: 3600,
  catalogRefreshSecondsMin: 1,
  circuitBreakerFailuresMax: 100,
  circuitBreakerFailuresMin: 1,
  cooldownSecondsMax: 3600,
  cooldownSecondsMin: 1,
  engineConcurrencyMax: 64,
  engineConcurrencyMin: 1,
  httpPortMax: 65_535,
  httpPortMin: 1,
  leaseSecondsMax: 3600,
  leaseSecondsMin: 5,
  pollIntervalMsMax: 60_000,
  pollIntervalMsMin: 50,
  queueSizeMax: 1_000_000,
  queueSizeMin: 1,
  rateLimitMax: 1_000_000,
  rateLimitMin: 1,
  recoveryIntervalSecondsMax: 3600,
  recoveryIntervalSecondsMin: 1,
  retentionHoursMax: 8760,
  retentionHoursMin: 1,
  retryAttemptsMax: 100,
  retryAttemptsMin: 1,
  timeoutSecondsMax: 3600,
  timeoutSecondsMin: 1,
  windowSecondsMax: 3600,
  windowSecondsMin: 1,
} as const;

/** Supported HTTP protocols for configured inference-engine endpoints. */
const EngineUrlProtocol = {
  http: "http:",
  https: "https:",
} as const;

/** Engine provider identifiers understood by this release. */
const EngineProvider = {
  stableDiffusionCpp: "stable-diffusion-cpp",
} as const;

/** Hardware backend identifiers exposed for observability and scheduling. */
const EngineBackend = {
  cpu: "cpu",
  cuda: "cuda",
  metal: "metal",
  rocm: "rocm",
  vulkan: "vulkan",
} as const;

/**
 * Optional generation capabilities an operator declares on a model alias.
 *
 * Text-to-image is not listed: every alias can do it, so declaring it would
 * only create a way to configure an engine that generates nothing. Each of
 * these, in contrast, depends on weights the engine loaded at launch, and the
 * platform can only know about them because the deployment says so.
 */
const ModelFeature = {
  controlNet: CapabilityWord.controlNet,
  hires: CapabilityWord.hires,
  imageToImage: CapabilityWord.imageToImage,
  inpaint: CapabilityWord.inpaint,
  ipAdapter: CapabilityWord.ipAdapter,
  lora: CapabilityWord.lora,
  multiControlNet: CapabilityWord.multiControlNet,
  referenceImages: CapabilityWord.referenceImages,
} as const;

/** Authentication modes supported by the HTTP adapter. */
const AuthMode = {
  bearer: "bearer",
  none: "none",
} as const;

/** Operator-facing configuration failure messages. */
const ConfigMessage = {
  duplicateEngineId: "duplicate engine id",
  engineNotAssigned: "model is not assigned to any engine",
  invalidEngineUrl: "engine has an invalid absolute URL",
  invalidModelFilename: "model filenames must match their catalog IDs",
  invalidYaml: "invalid YAML in configuration file",
  missingApiKey: `environment variable ${ConfigEnvironment.apiKey} is missing or empty`,
  noEngine: "at least one inference engine is required",
  unreadableFile: "cannot read configuration file",
  unsupportedProtocol: "unsupported protocol for engine",
  validationFailed: "invalid configuration",
} as const;

/** Syntax the Effect config provider uses to read the environment. */
const EnvironmentSyntax = {
  pathDelimiter: "__",
  urlPathSeparator: "/",
} as const;

/** Syntax of public sources and their required digests. */
const ModelAssetPattern = {
  guideId: /^(?:pose|softedge|depth)$/u,
  id: /^[a-z0-9][a-z0-9_-]*$/u,
  sha256: /^[a-fA-F0-9]{64}$/u,
  url: /^https:\/\/[^\s]+$/u,
} as const;

/** Checkpoint families supported by the native inpainting adapter. */
const ModelFamily = {
  sd1: "sd1",
  sdxl: "sdxl",
} as const;

/** Catalog directories and filename extensions used by the engine. */
const ModelAssetFile = {
  checkpoints: "checkpoints",
  controlnets: "controlnets",
  ggufExtension: ".gguf",
  guideExtension: ".onnx",
  guides: "guides",
  nameStart: 0,
  pathSeparator: "/",
  sdxlMixedSuffix: "-sdxl-mix",
  sdxlSuffix: "-sdxl",
  weightsExtension: ".safetensors",
} as const;

export {
  AuthMode,
  ConfigDefaults,
  ConfigEnvironment,
  ConfigInvariants,
  ConfigMessage,
  ConfigSchemaLimits,
  EngineBackend,
  EngineProvider,
  EngineUrlProtocol,
  EnvironmentSyntax,
  ModelAssetFile,
  ModelAssetPattern,
  ModelFamily,
  ModelFeature,
};
