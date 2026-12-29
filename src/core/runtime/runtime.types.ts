import type { ConfigService } from "@app/core/config/config.service";
import type { DatabaseError, StorageError } from "@app/core/errors/error.types";
import type { RateLimiter } from "@app/core/security/rate-limit.service";
import type { SecurityService } from "@app/core/security/security.service";
import type { CallbackRepository } from "@app/infrastructure/database/repository/callbacks/callback-repository.service";
import type { InputRepository } from "@app/infrastructure/database/repository/inputs/input-repository.service";
import type { JobRepository } from "@app/infrastructure/database/repository/jobs/job-repository.service";
import type { Dispatcher } from "@app/infrastructure/dispatcher/dispatcher.service";
import type { EngineCatalog } from "@app/infrastructure/engine/catalog/engine-catalog.service";
import type { EngineGateway } from "@app/infrastructure/engine/engine.service";
import type { EnginePool } from "@app/infrastructure/engine/pool/engine-pool.service";
import type { Notifier } from "@app/infrastructure/notifier/notifier.service";
import type { InputStorage } from "@app/infrastructure/storage/input-storage.service";
import type { ResultStorage } from "@app/infrastructure/storage/storage.service";
import type { ImageService } from "@app/modules/images/image.service";
import type { ImageGuideService } from "@app/modules/images/image-guide.service";
import type { JobService } from "@app/modules/jobs/job.service";
import type { ModelService } from "@app/modules/models/model.service";
import type { Layer, ManagedRuntime } from "effect";

/** Union of all services exposed to application code inside the runtime. */
type AppContext =
  | CallbackRepository
  | ConfigService
  | Dispatcher
  | EngineCatalog
  | EngineGateway
  | EnginePool
  | ImageGuideService
  | ImageService
  | InputRepository
  | InputStorage
  | JobRepository
  | JobService
  | ModelService
  | Notifier
  | RateLimiter
  | ResultStorage
  | SecurityService;

/** Optional fully-provided infrastructure layers replacing default adapters. */
interface RuntimeAdapterLayers {
  readonly callbackRepository?: Layer.Layer<CallbackRepository, DatabaseError>;
  readonly engineGateway?: Layer.Layer<EngineGateway>;
  readonly inputRepository?: Layer.Layer<InputRepository, DatabaseError>;
  readonly inputStorage?: Layer.Layer<InputStorage, StorageError>;
  readonly jobRepository?: Layer.Layer<JobRepository, DatabaseError>;
  readonly resultStorage?: Layer.Layer<ResultStorage, StorageError>;
}

/** Single application runtime type shared by every NestJS transport adapter. */
type AppRuntime = ManagedRuntime.ManagedRuntime<AppContext, never>;

export type { AppContext, AppRuntime, RuntimeAdapterLayers };
