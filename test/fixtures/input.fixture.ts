import type { DatabaseError, StorageError } from "@app/core/errors/error.types";
import type { ProbedImage } from "@app/infrastructure/storage/image-probe.helpers";
import type { InputStorageShape } from "@app/infrastructure/storage/input-storage.interface";
import type { InputRepositoryShape } from "@app/modules/images/image.interface";
import type {
  InputImage,
  StoredInputFile,
} from "@app/modules/images/image.types";
import { OutputMimeType } from "@app/modules/jobs/job.constants";
import { TestImagePayload, TestTempRoot } from "@test/fixtures/test.constants";
import { Effect, Option } from "effect";

/** Mutable in-memory upload registry a scenario can seed and then inspect. */
interface MemoryInputRegistry {
  readonly images: Map<string, InputImage>;
  readonly links: Map<string, readonly string[]>;
  readonly repository: InputRepositoryShape;
}

/**
 * Builds an upload registry backed by two maps rather than a database.
 *
 * @param {readonly InputImage[]} seeded - Uploads the scenario starts with.
 * @returns {MemoryInputRegistry} Registry plus the state it holds.
 */
const createMemoryInputRepository = (
  seeded: readonly InputImage[] = [],
): MemoryInputRegistry => {
  const images: Map<string, InputImage> = new Map(
    seeded.map((image: InputImage): readonly [string, InputImage] => [
      image.id,
      image,
    ]),
  );
  const links: Map<string, readonly string[]> = new Map();
  return {
    images,
    links,
    repository: {
      create: (image: InputImage): Effect.Effect<void, DatabaseError> =>
        Effect.sync((): void => {
          images.set(image.id, image);
        }),
      deleteMany: (
        ids: readonly string[],
      ): Effect.Effect<void, DatabaseError> =>
        Effect.sync((): void => {
          for (const id of ids) images.delete(id);
        }),
      getById: (
        id: string,
      ): Effect.Effect<Option.Option<InputImage>, DatabaseError> =>
        Effect.succeed(Option.fromNullable(images.get(id))),
      linkJob: (
        jobId: string,
        imageIds: readonly string[],
      ): Effect.Effect<void, DatabaseError> =>
        Effect.sync((): void => {
          links.set(jobId, imageIds);
        }),
      listExpired: (): Effect.Effect<readonly InputImage[], DatabaseError> =>
        Effect.succeed([...images.values()]),
      listForJob: (
        jobId: string,
      ): Effect.Effect<readonly InputImage[], DatabaseError> =>
        Effect.succeed(
          (links.get(jobId) ?? []).flatMap(
            (id: string): readonly InputImage[] =>
              Option.match(Option.fromNullable(images.get(id)), {
                onNone: (): readonly InputImage[] => [],
                onSome: (image: InputImage): readonly InputImage[] => [image],
              }),
          ),
        ),
    },
  };
};

/**
 * Builds an input storage port that keeps every payload in memory.
 *
 * @param {Map<string, string>} payloads - Base64 payloads keyed by image path.
 * @returns {InputStorageShape} Deterministic input storage port.
 */
const createMemoryInputStorage = (
  payloads: Map<string, string> = new Map(),
): InputStorageShape => ({
  readBase64: (image: InputImage): Effect.Effect<string, StorageError> =>
    Effect.succeed(payloads.get(image.path) ?? TestImagePayload.hello),
  remove: (image: InputImage): Effect.Effect<void, StorageError> =>
    Effect.sync((): void => {
      payloads.delete(image.path);
    }),
  write: (
    id: string,
    probed: ProbedImage,
    bytes: Uint8Array,
  ): Effect.Effect<StoredInputFile, StorageError> =>
    Effect.succeed({
      mimeType: OutputMimeType[probed.format],
      path: `${TestTempRoot}/${id}.${probed.format}`,
      sha256: "sha",
      sizeBytes: bytes.byteLength,
    }),
});

export type { MemoryInputRegistry };
export { createMemoryInputRepository, createMemoryInputStorage };
