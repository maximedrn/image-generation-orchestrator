/**
 * Identifiers of every `Effect.Service` in the platform.
 *
 * Collected here so the whole service registry is visible in one place and two
 * services cannot silently claim the same identity.
 */
const ServiceTag = {
  callbackRepository: "platform/infrastructure/CallbackRepository",
  configService: "platform/core/ConfigService",
  databaseService: "platform/infrastructure/DatabaseService",
  dispatcher: "platform/infrastructure/Dispatcher",
  engineCatalog: "platform/infrastructure/EngineCatalog",
  engineGateway: "platform/infrastructure/EngineGateway",
  enginePool: "platform/infrastructure/EnginePool",
  imageGuideService: "platform/modules/ImageGuideService",
  imageService: "platform/modules/ImageService",
  inputRepository: "platform/infrastructure/InputRepository",
  inputStorage: "platform/infrastructure/InputStorage",
  jobRepository: "platform/infrastructure/JobRepository",
  jobService: "platform/modules/JobService",
  modelDownloader: "platform/infrastructure/ModelDownloader",
  modelService: "platform/modules/ModelService",
  notifier: "platform/infrastructure/Notifier",
  rateLimiter: "platform/core/RateLimiter",
  resultStorage: "platform/infrastructure/ResultStorage",
  securityService: "platform/core/SecurityService",
} as const;

export { ServiceTag };
