import type { StorageError } from "@app/core/errors/error.types";
import type { ProbedImage } from "@app/infrastructure/storage/image-probe.helpers";
import type {
  InputImage,
  StoredInputFile,
} from "@app/modules/images/image.types";
import type { Effect } from "effect";

/** Storage port for the images a caller uploads as generation input. */
interface InputStorageShape {
  /** Reads one stored input as base64, which is how every engine takes it. */
  readonly readBase64: (
    image: InputImage,
  ) => Effect.Effect<string, StorageError>;
  /** Deletes one stored input, tolerating a file that is already gone. */
  readonly remove: (image: InputImage) => Effect.Effect<void, StorageError>;
  /** Publishes one uploaded payload and describes the file it wrote. */
  readonly write: (
    id: string,
    probed: ProbedImage,
    bytes: Uint8Array,
  ) => Effect.Effect<StoredInputFile, StorageError>;
}

export type { InputStorageShape };
