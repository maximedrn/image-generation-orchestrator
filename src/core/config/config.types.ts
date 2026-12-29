import type {
  AuthMode,
  EngineBackend,
  EngineProvider,
  ModelFamily,
  ModelFeature,
} from "@app/core/config/config.constants";
import type { ModelAssets } from "@app/core/config/schema/model-assets.schema";

/** HTTP listener configuration. */
interface ServerConfig {
  readonly bodyLimitBytes: number;
  readonly host: string;
  readonly port: number;
  readonly trustProxy: boolean;
}

/** Authentication configuration with the resolved secret kept in memory only. */
interface SecurityConfig {
  readonly apiKey: string;
  readonly auth: AuthModeValue;
}

/** Durable queue and dispatcher timing configuration. */
interface QueueConfig {
  readonly leaseSeconds: number;
  readonly maxAttempts: number;
  readonly maxQueuedJobs: number;
  readonly maxRunningJobs: number;
  readonly pollIntervalMs: number;
  readonly recoveryIntervalSeconds: number;
}

/**
 * Terminal callback delivery configuration.
 *
 * `secret` is empty when the deployment has none. That is a supported state
 * rather than a broken one -- a platform nobody asks to be called back by does
 * not need a signing key -- and it is why a submission carrying a callback URL
 * is refused rather than accepted and silently never answered.
 */
interface CallbacksConfig {
  readonly allowedUrls: readonly string[];
  readonly allowInsecure: boolean;
  readonly allowPrivateHosts: boolean;
  readonly keyId: string;
  readonly maxAttempts: number;
  readonly pollIntervalMs: number;
  readonly publicBaseUrl: string;
  readonly retryBackoffSeconds: number;
  readonly secret: string;
  readonly timeoutSeconds: number;
}

/** Public request guardrails. */
interface LimitsConfig {
  readonly maxBatch: number;
  readonly maxControlNetPixels?: number;
  readonly maxHeight: number;
  readonly maxImageBytes: number;
  readonly maxInputBytes: number;
  readonly maxInputPixels: number;
  readonly maxJobCost: number;
  readonly maxLoras: number;
  readonly maxPixels: number;
  readonly maxReferenceImages: number;
  readonly maxSteps: number;
  readonly maxWidth: number;
}

/** One public model alias, its safety bounds and the capabilities it offers. */
interface ModelConfig {
  readonly family?: (typeof ModelFamily)[keyof typeof ModelFamily];
  readonly features: readonly ModelFeatureValue[];
  readonly maxHeight: number;
  readonly maxWidth: number;
}

/** Refresh cadence of the cached engine capability catalog. */
interface CatalogConfig {
  readonly refreshSeconds: number;
}

/** Local storage configuration for generated results and uploaded inputs. */
interface StorageConfig {
  readonly inputRetentionHours: number;
  readonly root: string;
}

/** Local fixed-window rate-limit configuration. */
interface RateLimitConfig {
  readonly maxRequests: number;
  readonly maxTrackedClients: number;
  readonly windowSeconds: number;
}

/** Per-engine circuit-breaker configuration. */
interface CircuitBreakerConfig {
  readonly cooldownSeconds: number;
  readonly failureThreshold: number;
}

/** One concrete inference-engine instance registered with the scheduler. */
interface EngineConfig {
  readonly backend: EngineBackendValue;
  readonly circuitBreaker: CircuitBreakerConfig;
  readonly id: string;
  readonly maxConcurrent: number;
  readonly modelAssets?: ModelAssets;
  readonly models: readonly string[];
  readonly provider: EngineProviderValue;
  readonly requestTimeoutSeconds: number;
  readonly sdxlModels?: readonly string[];
  readonly url: string;
}

/** One declared model artefact fetched into the local model directory. */
interface ModelDownload {
  readonly name: string;
  readonly sha256?: string;
  readonly url: string;
  readonly verifyExisting?: boolean;
}

/** Local model directory and the artefacts to fetch into it. */
interface ModelsConfig {
  readonly assets?: ModelAssets;
  readonly directory: string;
  readonly downloads: readonly ModelDownload[];
}

/** Fully decoded, immutable application configuration. */
interface PlatformConfig {
  readonly callbacks: CallbacksConfig;
  readonly catalog: CatalogConfig;
  readonly engines: readonly EngineConfig[];
  readonly limits: LimitsConfig;
  readonly modelSource: ModelsConfig;
  readonly models: Readonly<Record<string, ModelConfig>>;
  readonly queue: QueueConfig;
  readonly rateLimit: RateLimitConfig;
  readonly security: SecurityConfig;
  readonly server: ServerConfig;
  readonly storage: StorageConfig;
}

/** Environment overrides applied on top of the decoded YAML document. */
interface ConfigOverlay {
  readonly apiKey: string;
  readonly callbackSecret: string;
  readonly callbackUrl?: string | undefined;
  readonly engineBackend?: EngineBackendValue;
  readonly engineUrl?: string;
  readonly modelDirectory: string;
  readonly port?: number;
}

/** Authentication mode literal union. */
type AuthModeValue = (typeof AuthMode)[keyof typeof AuthMode];

/** Hardware backend literal union. */
type EngineBackendValue = (typeof EngineBackend)[keyof typeof EngineBackend];

/** Engine-provider literal union. */
type EngineProviderValue = (typeof EngineProvider)[keyof typeof EngineProvider];

/** Declared model capability literal union. */
type ModelFeatureValue = (typeof ModelFeature)[keyof typeof ModelFeature];

export type {
  AuthModeValue,
  CallbacksConfig,
  CatalogConfig,
  CircuitBreakerConfig,
  ConfigOverlay,
  EngineBackendValue,
  EngineConfig,
  EngineProviderValue,
  LimitsConfig,
  ModelConfig,
  ModelDownload,
  ModelFeatureValue,
  ModelsConfig,
  PlatformConfig,
  QueueConfig,
  RateLimitConfig,
  SecurityConfig,
  ServerConfig,
  StorageConfig,
};
