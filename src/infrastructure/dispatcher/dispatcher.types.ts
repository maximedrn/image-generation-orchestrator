import type {
  EngineConfig,
  PlatformConfig,
} from "@app/core/config/config.types";
import type { DatabaseError, StorageError } from "@app/core/errors/error.types";
import type { EngineCatalogShape } from "@app/infrastructure/engine/catalog/engine-catalog.interface";
import type {
  EngineGatewayError,
  EngineGatewayShape,
  EnginePoolShape,
} from "@app/infrastructure/engine/engine.interface";
import type { InputStorageShape } from "@app/infrastructure/storage/input-storage.interface";
import type { ResultStorageShape } from "@app/infrastructure/storage/storage.interface";
import type { InputRepositoryShape } from "@app/modules/images/image.interface";
import type { JobRepositoryShape } from "@app/modules/jobs/job.interface";
import type { Effect } from "effect";

/** Infrastructure captured by dispatcher workers. */
interface DispatcherWorkerDependencies {
  readonly catalog: EngineCatalogShape;
  readonly config: PlatformConfig;
  readonly gateway: EngineGatewayShape;
  readonly inputRepository: InputRepositoryShape;
  readonly inputs: InputStorageShape;
  readonly pool: EnginePoolShape;
  readonly repository: JobRepositoryShape;
  readonly storage: ResultStorageShape;
}

/** State required for one remote event subscription. */
interface DispatcherObservation {
  readonly consecutiveFailures: number;
  readonly engine: EngineConfig;
  readonly remoteJobId: string;
}

/** Tracks whether a connection delivered a frame and settled the job. */
interface RemoteStreamState {
  active: boolean;
  received: boolean;
}

/** Work performed against both a durable job and its remote engine. */
type RemoteWork<A> = Effect.Effect<
  A,
  DatabaseError | EngineGatewayError | StorageError
>;

/** Durable observation and persistence errors within the worker. */
type JobObservation<A> = Effect.Effect<A, DatabaseError | StorageError>;

export type {
  DispatcherObservation,
  DispatcherWorkerDependencies,
  JobObservation,
  RemoteStreamState,
  RemoteWork,
};
