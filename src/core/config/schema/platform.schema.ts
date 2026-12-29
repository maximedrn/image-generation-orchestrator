import {
  AuthMode,
  ConfigSchemaLimits,
  EngineBackend,
  EngineProvider,
  ModelFamily,
  ModelFeature,
} from "@app/core/config/config.constants";
import type { ModelFeatureValue } from "@app/core/config/config.types";
import { ModelAssetsSchema } from "@app/core/config/schema/model-assets.schema";
import { Schema } from "effect";

/** Non-empty string reused by every textual configuration field. */
const NonEmptyString: Schema.Schema<string> = Schema.NonEmptyString;

/** Strictly positive integer reused by every bounded numeric field. */
const PositiveInteger: Schema.Schema<number> = Schema.Int.pipe(
  Schema.positive(),
);

/**
 * Builds a bounded integer schema from an inclusive range.
 *
 * @param {number} minimum - Smallest accepted value.
 * @param {number} maximum - Largest accepted value.
 * @returns {Schema.Schema<number>} Bounded integer schema.
 */
const boundedInteger = (
  minimum: number,
  maximum: number,
): Schema.Schema<number> => Schema.Int.pipe(Schema.between(minimum, maximum));

/** HTTP listener section of the YAML document. */
const ServerSchema = Schema.Struct({
  bodyLimitBytes: boundedInteger(
    ConfigSchemaLimits.bodyBytesMin,
    ConfigSchemaLimits.bodyBytesMax,
  ),
  host: NonEmptyString,
  port: boundedInteger(
    ConfigSchemaLimits.httpPortMin,
    ConfigSchemaLimits.httpPortMax,
  ),
  // Defaults to false: enabling it without a trusted proxy in front lets any
  // caller forge X-Forwarded-For and get a fresh rate-limit bucket per request.
  trustProxy: Schema.optionalWith(Schema.Boolean, {
    /** Value used when the key is absent from the document. */
    default: (): boolean => false,
  }),
});

/** Authentication section of the YAML document. */
const SecuritySchema = Schema.Struct({
  auth: Schema.Literal(AuthMode.bearer, AuthMode.none),
});

/** Durable queue and dispatcher timing section. */
const QueueSchema = Schema.Struct({
  leaseSeconds: boundedInteger(
    ConfigSchemaLimits.leaseSecondsMin,
    ConfigSchemaLimits.leaseSecondsMax,
  ),
  maxAttempts: boundedInteger(
    ConfigSchemaLimits.retryAttemptsMin,
    ConfigSchemaLimits.retryAttemptsMax,
  ),
  maxQueuedJobs: boundedInteger(
    ConfigSchemaLimits.queueSizeMin,
    ConfigSchemaLimits.queueSizeMax,
  ),
  maxRunningJobs: PositiveInteger,
  pollIntervalMs: boundedInteger(
    ConfigSchemaLimits.pollIntervalMsMin,
    ConfigSchemaLimits.pollIntervalMsMax,
  ),
  recoveryIntervalSeconds: boundedInteger(
    ConfigSchemaLimits.recoveryIntervalSecondsMin,
    ConfigSchemaLimits.recoveryIntervalSecondsMax,
  ),
});

/**
 * Terminal callback delivery section.
 *
 * Present even on a deployment that never sends one: the cadence and the retry
 * budget are structure, while the secret is not, and a section that appeared
 * only when callbacks were wanted would make the shape of the document depend
 * on the environment.
 */
const CallbacksSchema = Schema.Struct({
  allowedUrls: Schema.optionalWith(Schema.Array(NonEmptyString), {
    /**
     * Supplies the default callback destinations.
     * @return {readonly string[]} Empty list until configured.
     */
    default: (): readonly string[] => [],
  }),
  // Plain HTTP is off unless an operator turns it on. A signed body over HTTP
  // is still readable by anything on the path, and a generation result says
  // what a user asked for.
  allowInsecure: Schema.optionalWith(Schema.Boolean, {
    /** Value used when the key is absent from the document. */
    default: (): boolean => false,
  }),
  // Off, and it should stay off anywhere a caller the operator does not
  // control can submit a job. The address guard exists to stop a submission
  // becoming "make this request to 169.254.169.254 for me"; an operator who
  // runs the whole platform on one private network and says so is the one
  // case where that is not what is happening.
  allowPrivateHosts: Schema.optionalWith(Schema.Boolean, {
    /** Value used when the key is absent from the document. */
    default: (): boolean => false,
  }),
  // Named rather than implicit so the signing secret can be rotated by adding
  // the next key to the receiver and cutting over, instead of stopping both
  // sides at the same instant.
  keyId: NonEmptyString,
  maxAttempts: boundedInteger(
    ConfigSchemaLimits.retryAttemptsMin,
    ConfigSchemaLimits.retryAttemptsMax,
  ),
  pollIntervalMs: boundedInteger(
    ConfigSchemaLimits.pollIntervalMsMin,
    ConfigSchemaLimits.pollIntervalMsMax,
  ),
  // Where a receiver can reach the results. Configured rather than derived
  // from the listener, which is bound to 0.0.0.0 and says nothing about the
  // address the rest of the world uses.
  publicBaseUrl: NonEmptyString,
  retryBackoffSeconds: boundedInteger(
    ConfigSchemaLimits.recoveryIntervalSecondsMin,
    ConfigSchemaLimits.recoveryIntervalSecondsMax,
  ),
  timeoutSeconds: boundedInteger(
    ConfigSchemaLimits.timeoutSecondsMin,
    ConfigSchemaLimits.timeoutSecondsMax,
  ),
});

/** Public request guardrails section. */
const LimitsSchema = Schema.Struct({
  maxBatch: PositiveInteger,
  maxControlNetPixels: Schema.optionalWith(PositiveInteger, { exact: true }),
  maxHeight: PositiveInteger,
  maxImageBytes: PositiveInteger,
  maxInputBytes: PositiveInteger,
  maxInputPixels: PositiveInteger,
  maxJobCost: PositiveInteger,
  maxLoras: PositiveInteger,
  maxPixels: PositiveInteger,
  maxReferenceImages: PositiveInteger,
  maxSteps: PositiveInteger,
  maxWidth: PositiveInteger,
});

/** Per-model safety bounds and declared capabilities section. */
const ModelSchema = Schema.Struct({
  family: Schema.optionalWith(
    Schema.Literal(ModelFamily.sd1, ModelFamily.sdxl),
    {
      exact: true,
    },
  ),
  // Absent means text-to-image only: an alias whose engine loaded nothing but a
  // checkpoint is the common case, and it should not have to say so.
  features: Schema.optionalWith(
    Schema.Array(
      Schema.Literal(
        ModelFeature.controlNet,
        ModelFeature.hires,
        ModelFeature.imageToImage,
        ModelFeature.inpaint,
        ModelFeature.ipAdapter,
        ModelFeature.lora,
        ModelFeature.multiControlNet,
        ModelFeature.referenceImages,
      ),
    ),
    {
      /** Value used when the key is absent from the document. */
      default: (): readonly ModelFeatureValue[] => [],
    },
  ),
  maxHeight: PositiveInteger,
  maxWidth: PositiveInteger,
});

/** Engine capability catalog refresh section. */
const CatalogSchema = Schema.Struct({
  refreshSeconds: boundedInteger(
    ConfigSchemaLimits.catalogRefreshSecondsMin,
    ConfigSchemaLimits.catalogRefreshSecondsMax,
  ),
});

/** One registered inference-engine instance. */
const EngineSchema = Schema.Struct({
  backend: Schema.Literal(
    EngineBackend.cpu,
    EngineBackend.cuda,
    EngineBackend.metal,
    EngineBackend.rocm,
    EngineBackend.vulkan,
  ),
  circuitBreaker: Schema.Struct({
    cooldownSeconds: boundedInteger(
      ConfigSchemaLimits.cooldownSecondsMin,
      ConfigSchemaLimits.cooldownSecondsMax,
    ),
    failureThreshold: boundedInteger(
      ConfigSchemaLimits.circuitBreakerFailuresMin,
      ConfigSchemaLimits.circuitBreakerFailuresMax,
    ),
  }),
  id: NonEmptyString,
  maxConcurrent: boundedInteger(
    ConfigSchemaLimits.engineConcurrencyMin,
    ConfigSchemaLimits.engineConcurrencyMax,
  ),
  models: Schema.Array(NonEmptyString),
  provider: Schema.Literal(EngineProvider.stableDiffusionCpp),
  requestTimeoutSeconds: boundedInteger(
    ConfigSchemaLimits.timeoutSecondsMin,
    ConfigSchemaLimits.timeoutSecondsMax,
  ),
  url: NonEmptyString,
});

/** Local fixed-window rate-limit section. */
const RateLimitSchema = Schema.Struct({
  maxRequests: boundedInteger(
    ConfigSchemaLimits.rateLimitMin,
    ConfigSchemaLimits.rateLimitMax,
  ),
  maxTrackedClients: boundedInteger(
    ConfigSchemaLimits.rateLimitMin,
    ConfigSchemaLimits.rateLimitMax,
  ),
  windowSeconds: boundedInteger(
    ConfigSchemaLimits.windowSecondsMin,
    ConfigSchemaLimits.windowSecondsMax,
  ),
});

/** Complete YAML document accepted by the platform. */
const PlatformConfigFileSchema = Schema.Struct({
  assets: ModelAssetsSchema,
  callbacks: CallbacksSchema,
  catalog: CatalogSchema,
  engines: Schema.Array(EngineSchema),
  limits: LimitsSchema,
  models: Schema.Record({ key: NonEmptyString, value: ModelSchema }),
  queue: QueueSchema,
  rateLimit: RateLimitSchema,
  security: SecuritySchema,
  server: ServerSchema,
  storage: Schema.Struct({
    inputRetentionHours: boundedInteger(
      ConfigSchemaLimits.retentionHoursMin,
      ConfigSchemaLimits.retentionHoursMax,
    ),
    root: NonEmptyString,
  }),
});

/** Structurally decoded YAML document before the environment overlay. */
type PlatformConfigFile = Schema.Schema.Type<typeof PlatformConfigFileSchema>;

export type { PlatformConfigFile };
export { PlatformConfigFileSchema };
