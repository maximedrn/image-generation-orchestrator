import type {
  DatabaseError,
  InvalidRequestError,
  LimitExceededError,
  RateLimitedError,
  StorageError,
} from "@app/core/errors/error.types";
import type {
  InputImage,
  InputImageResponse,
} from "@app/modules/images/image.types";
import type { Effect, Option } from "effect";

/** Errors exposed by the image upload use case. */
type ImageServiceError =
  | DatabaseError
  | InvalidRequestError
  | LimitExceededError
  | RateLimitedError
  | StorageError;

/** Application port consumed by the NestJS upload adapter. */
interface ImageServiceShape {
  /** Validates, stores and registers one uploaded image. */
  readonly upload: (
    bytes: Uint8Array,
    clientKey: string,
  ) => Effect.Effect<InputImageResponse, ImageServiceError>;
}

/** Persistence port for the uploaded input registry. */
interface InputRepositoryShape {
  /** Registers one published upload. */
  readonly create: (image: InputImage) => Effect.Effect<void, DatabaseError>;
  /** Deletes the registry rows of inputs whose files are already gone. */
  readonly deleteMany: (
    ids: readonly string[],
  ) => Effect.Effect<void, DatabaseError>;
  /** Reads one registered upload. */
  readonly getById: (
    id: string,
  ) => Effect.Effect<Option.Option<InputImage>, DatabaseError>;
  /** Records which uploads a job references, so retention can spare them. */
  readonly linkJob: (
    jobId: string,
    imageIds: readonly string[],
  ) => Effect.Effect<void, DatabaseError>;
  /** Lists uploads older than a cutoff that no unfinished job still needs. */
  readonly listExpired: (
    cutoff: string,
  ) => Effect.Effect<readonly InputImage[], DatabaseError>;
  /** Lists the uploads one job references, in a stable order. */
  readonly listForJob: (
    jobId: string,
  ) => Effect.Effect<readonly InputImage[], DatabaseError>;
}

export type { ImageServiceError, ImageServiceShape, InputRepositoryShape };
