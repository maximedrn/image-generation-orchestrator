import { describe, expect, test } from "bun:test";
import { ConfigService } from "@app/core/config/config.service";
import type { PlatformConfig } from "@app/core/config/config.types";
import type { StorageError } from "@app/core/errors/error.types";
import type { ProbedImage } from "@app/infrastructure/storage/image-probe.helpers";
import type { InputStorageShape } from "@app/infrastructure/storage/input-storage.interface";
import { InputStorage } from "@app/infrastructure/storage/input-storage.service";
import type {
  InputImage,
  StoredInputFile,
} from "@app/modules/images/image.types";
import { OutputFormat, OutputMimeType } from "@app/modules/jobs/job.constants";
import { BunFileSystem } from "@effect/platform-bun";
import { createPlatformConfigFixture } from "@test/fixtures/platform.fixture";
import { TestImagePayload, TestTempRoot } from "@test/fixtures/test.constants";
import { Effect } from "effect";

/** Identifier every scenario publishes its upload under. */
const UploadId: string = "img_storage-1";

/** Container the storage is told the payload holds. */
const ProbedPng: ProbedImage = {
  format: OutputFormat.png,
  height: 64,
  width: 64,
};

/** Payload every scenario writes, whose text form the read must return. */
const Payload: Uint8Array = new TextEncoder().encode("hello");

/**
 * Runs one effect against real input storage over a disposable root.
 *
 * @param {Effect.Effect<A, StorageError, InputStorage>} effect - Scenario.
 * @returns {Promise<A>} Result of the scenario.
 */
const runStorage = <A>(
  effect: Effect.Effect<A, StorageError, InputStorage>,
): Promise<A> => {
  const root: string = `${TestTempRoot}/platform-inputs-${crypto.randomUUID()}`;
  const config: PlatformConfig = createPlatformConfigFixture(root);
  return Effect.runPromise(
    effect.pipe(
      Effect.provide(InputStorage.Default),
      Effect.provideService(ConfigService, config),
      Effect.provide(BunFileSystem.layer),
    ),
  );
};

/**
 * Builds the durable metadata a published file would be registered under.
 *
 * @param {StoredInputFile} file - File the storage published.
 * @returns {InputImage} Metadata the read and remove paths take.
 */
const toImage = (file: StoredInputFile): InputImage => ({
  createdAt: "2026-08-16T09:11:58.004Z",
  height: ProbedPng.height,
  id: UploadId,
  mimeType: file.mimeType,
  path: file.path,
  sha256: file.sha256,
  sizeBytes: file.sizeBytes,
  width: ProbedPng.width,
});

describe("input storage against a real filesystem", (): void => {
  test("publishes an upload and reads it back as base64", async (): Promise<void> => {
    const payload: string = await runStorage(
      Effect.gen(function* writeReadEffect() {
        const storage: InputStorageShape = yield* InputStorage;
        const file: StoredInputFile = yield* storage.write(
          UploadId,
          ProbedPng,
          Payload,
        );
        return yield* storage.readBase64(toImage(file));
      }),
    );
    // Base64 is the only form every engine takes its images in.
    expect(payload).toBe(TestImagePayload.hello);
  });

  // The extension follows the probed container, not the declared media type,
  // so what sits on disk always matches what is actually in the file.
  test("describes the file it published", async (): Promise<void> => {
    const file: StoredInputFile = await runStorage(
      Effect.flatMap(
        InputStorage,
        (
          storage: InputStorageShape,
        ): Effect.Effect<StoredInputFile, StorageError> =>
          storage.write(UploadId, ProbedPng, Payload),
      ),
    );
    expect(file.mimeType).toBe(OutputMimeType.png);
    expect(file.path.endsWith(`${UploadId}.png`)).toBe(true);
    expect(file.sizeBytes).toBe(Payload.byteLength);
    expect(file.sha256).toHaveLength(64);
  });

  test("removes a published upload", async (): Promise<void> => {
    const readable: boolean = await runStorage(
      Effect.gen(function* removeEffect() {
        const storage: InputStorageShape = yield* InputStorage;
        const file: StoredInputFile = yield* storage.write(
          UploadId,
          ProbedPng,
          Payload,
        );
        const image: InputImage = toImage(file);
        yield* storage.remove(image);
        return yield* storage.readBase64(image).pipe(
          Effect.match({
            onFailure: (): boolean => false,
            onSuccess: (): boolean => true,
          }),
        );
      }),
    );
    expect(readable).toBe(false);
  });

  test("reports a read of an upload that is no longer there", async (): Promise<void> => {
    const failed: boolean = await runStorage(
      Effect.flatMap(
        InputStorage,
        (storage: InputStorageShape): Effect.Effect<boolean> =>
          storage
            .readBase64(
              toImage({
                mimeType: OutputMimeType.png,
                path: `${TestTempRoot}/platform-inputs-absent/img_missing.png`,
                sha256: "sha",
                sizeBytes: 0,
              }),
            )
            .pipe(
              Effect.match({
                onFailure: (): boolean => true,
                onSuccess: (): boolean => false,
              }),
            ),
      ),
    );
    expect(failed).toBe(true);
  });
});
