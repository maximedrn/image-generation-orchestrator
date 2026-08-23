import type { DatabaseError, StorageError } from "@app/core/errors/error.types";
import type { DispatcherWorkerDependencies } from "@app/infrastructure/dispatcher/dispatcher.types";
import type { EngineGatewayError } from "@app/infrastructure/engine/engine.interface";
import type {
  EngineCapabilities,
  EngineLora,
  EngineLoraBinding,
  EngineReservation,
  EngineSubmission,
} from "@app/infrastructure/engine/engine.types";
import type { InputImage } from "@app/modules/images/image.types";
import type { Job, JobLoraSelection } from "@app/modules/jobs/job.types";
import { Effect, Option } from "effect";

/** Failures raised while reading what a job references from local storage. */
type ResolutionError = DatabaseError | StorageError;

/**
 * Reads every image a job references, keyed by the identifier it used.
 *
 * The association comes from the link table written at admission rather than
 * from walking the stored request, so adding a conditioning field later cannot
 * silently leave an image unresolved.
 *
 * @param {Job} job - Claimed durable job.
 * @param {DispatcherWorkerDependencies} dependencies - Worker dependencies.
 * @returns {Effect.Effect<Readonly<Record<string, string>>, ResolutionError>} Payloads.
 */
const resolveJobImages = (
  job: Job,
  dependencies: DispatcherWorkerDependencies,
): Effect.Effect<Readonly<Record<string, string>>, ResolutionError> =>
  dependencies.inputRepository.listForJob(job.id).pipe(
    Effect.flatMap(
      (
        images: readonly InputImage[],
      ): Effect.Effect<readonly (readonly [string, string])[], StorageError> =>
        Effect.forEach(
          images,
          (
            image: InputImage,
          ): Effect.Effect<readonly [string, string], StorageError> =>
            dependencies.inputs
              .readBase64(image)
              .pipe(
                Effect.map((payload: string): readonly [string, string] => [
                  image.id,
                  payload,
                ]),
              ),
        ),
    ),
    Effect.map(
      (
        entries: readonly (readonly [string, string])[],
      ): Readonly<Record<string, string>> => Object.fromEntries(entries),
    ),
  );

/**
 * Binds every selected LoRA to the path the reserved engine resolves it under.
 *
 * A selection the engine no longer offers is dropped rather than failing the
 * job: admission already checked the name against the catalog, so reaching
 * here means the engine changed underneath an accepted request.
 *
 * @param {Job} job - Claimed durable job.
 * @param {EngineCapabilities} capabilities - What the reserved engine offers.
 * @returns {readonly EngineLoraBinding[]} Bindings the adapter can send.
 */
const bindJobLoras = (
  job: Job,
  capabilities: EngineCapabilities,
): readonly EngineLoraBinding[] => {
  const paths: ReadonlyMap<string, string> = new Map(
    capabilities.loras.map((lora: EngineLora): readonly [string, string] => [
      lora.name,
      lora.path,
    ]),
  );
  return (job.request.loras ?? []).flatMap(
    (selection: JobLoraSelection): readonly EngineLoraBinding[] =>
      Option.match(Option.fromNullable(paths.get(selection.name)), {
        onNone: (): readonly EngineLoraBinding[] => [],
        onSome: (path: string): readonly EngineLoraBinding[] => [
          { path, weight: selection.weight },
        ],
      }),
  );
};

/**
 * Resolves the LoRA bindings of a job, contacting the engine only if it uses any.
 *
 * @param {Job} job - Claimed durable job.
 * @param {EngineReservation} reservation - Held engine reservation.
 * @param {DispatcherWorkerDependencies} dependencies - Worker dependencies.
 * @returns {Effect.Effect<readonly EngineLoraBinding[], EngineGatewayError>} Bindings.
 */
const resolveJobLoras = (
  job: Job,
  reservation: EngineReservation,
  dependencies: DispatcherWorkerDependencies,
): Effect.Effect<readonly EngineLoraBinding[], EngineGatewayError> =>
  (job.request.loras ?? []).length === 0
    ? Effect.succeed<readonly EngineLoraBinding[]>([])
    : dependencies.catalog
        .require(reservation.engine)
        .pipe(
          Effect.map(
            (capabilities: EngineCapabilities): readonly EngineLoraBinding[] =>
              bindJobLoras(job, capabilities),
          ),
        );

/**
 * Submits one job with its LoRA selection bound to the reserved engine.
 *
 * Both steps talk to the engine, so both count against its circuit breaker,
 * which is why the LoRA lookup happens here rather than beside the local
 * image resolution.
 *
 * @param {Job} job - Claimed durable job.
 * @param {EngineReservation} reservation - Held engine reservation.
 * @param {Readonly<Record<string, string>>} images - Resolved image payloads.
 * @param {DispatcherWorkerDependencies} dependencies - Worker dependencies.
 * @returns {Effect.Effect<EngineSubmission, EngineGatewayError>} Accepted submission.
 */
const submitGeneration = (
  job: Job,
  reservation: EngineReservation,
  images: Readonly<Record<string, string>>,
  dependencies: DispatcherWorkerDependencies,
): Effect.Effect<EngineSubmission, EngineGatewayError> =>
  resolveJobLoras(job, reservation, dependencies).pipe(
    Effect.flatMap(
      (
        loras: readonly EngineLoraBinding[],
      ): Effect.Effect<EngineSubmission, EngineGatewayError> =>
        dependencies.gateway.submit(reservation.engine, {
          images,
          job: job.request,
          loras,
        }),
    ),
  );

export type { ResolutionError };
export { bindJobLoras, resolveJobImages, resolveJobLoras, submitGeneration };
