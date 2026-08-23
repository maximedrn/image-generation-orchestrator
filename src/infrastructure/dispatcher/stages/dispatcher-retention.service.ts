import type { DatabaseError } from "@app/core/errors/error.types";
import { DispatcherMessage } from "@app/infrastructure/dispatcher/dispatcher.constants";
import type { DispatcherWorkerDependencies } from "@app/infrastructure/dispatcher/dispatcher.types";
import type { InputImage } from "@app/modules/images/image.types";
import { DateTime, Duration, Effect } from "effect";

/**
 * Computes the instant before which an unreferenced upload may be removed.
 *
 * @param {number} retentionHours - Configured retention window.
 * @returns {Effect.Effect<string>} ISO-8601 cutoff read from the Effect clock.
 */
const createRetentionCutoff = (retentionHours: number): Effect.Effect<string> =>
  DateTime.now.pipe(
    Effect.map((now: DateTime.Utc): string =>
      DateTime.formatIso(
        DateTime.subtractDuration(now, Duration.hours(retentionHours)),
      ),
    ),
  );

/**
 * Deletes one expired upload, forgetting it only once its file is gone.
 *
 * Order matters: a registry row removed before its file would leave the file
 * with nothing referencing it, and nothing able to find it again.
 *
 * @param {InputImage} image - Expired upload.
 * @param {DispatcherWorkerDependencies} dependencies - Worker dependencies.
 * @returns {Effect.Effect<readonly string[]>} Identifier to forget, or nothing.
 */
const removeExpiredInput = (
  image: InputImage,
  dependencies: DispatcherWorkerDependencies,
): Effect.Effect<readonly string[]> =>
  dependencies.inputs.remove(image).pipe(
    Effect.as<readonly string[]>([image.id]),
    Effect.catchAll(
      (): Effect.Effect<readonly string[]> =>
        Effect.logWarning(DispatcherMessage.inputRemovalFailed, {
          imageId: image.id,
        }).pipe(Effect.as<readonly string[]>([])),
    ),
  );

/**
 * Removes every upload past the retention window that no unfinished job needs.
 *
 * @param {DispatcherWorkerDependencies} dependencies - Worker dependencies.
 * @returns {Effect.Effect<void, DatabaseError>} One retention pass.
 */
const collectExpiredInputs = (
  dependencies: DispatcherWorkerDependencies,
): Effect.Effect<void, DatabaseError> =>
  Effect.gen(function* collectExpiredInputsEffect() {
    const cutoff: string = yield* createRetentionCutoff(
      dependencies.config.storage.inputRetentionHours,
    );
    const expired: readonly InputImage[] =
      yield* dependencies.inputRepository.listExpired(cutoff);
    if (expired.length === 0) return;
    const removed: readonly (readonly string[])[] = yield* Effect.forEach(
      expired,
      (image: InputImage): Effect.Effect<readonly string[]> =>
        removeExpiredInput(image, dependencies),
    );
    yield* dependencies.inputRepository.deleteMany(removed.flat());
  });

/**
 * Contains repository failures from one retention pass.
 *
 * @param {DispatcherWorkerDependencies} dependencies - Worker dependencies.
 * @returns {Effect.Effect<void>} Safe retention operation.
 */
const safeCollectExpiredInputs = (
  dependencies: DispatcherWorkerDependencies,
): Effect.Effect<void> =>
  collectExpiredInputs(dependencies).pipe(
    Effect.catchAll(
      (error: DatabaseError): Effect.Effect<void> =>
        Effect.logError(DispatcherMessage.retentionFailed, {
          errorTag: error._tag,
        }),
    ),
  );

export {
  collectExpiredInputs,
  createRetentionCutoff,
  removeExpiredInput,
  safeCollectExpiredInputs,
};
