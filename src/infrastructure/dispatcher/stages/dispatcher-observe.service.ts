import { ErrorTag } from "@app/core/errors/error.constants";
import {
  type DatabaseError,
  EngineUnavailableError,
  type StorageError,
} from "@app/core/errors/error.types";
import {
  DispatcherMessage,
  DispatcherObservationSetting,
} from "@app/infrastructure/dispatcher/dispatcher.constants";
import { createLeaseDeadline } from "@app/infrastructure/dispatcher/dispatcher.helpers";
import type {
  DispatcherObservation,
  DispatcherWorkerDependencies,
  JobObservation,
  RemoteStreamState,
  RemoteWork,
} from "@app/infrastructure/dispatcher/dispatcher.types";
import {
  persistCompletedJob,
  persistProgress,
  persistRemoteCancellation,
  persistRemoteFailure,
  persistStorageFailure,
  retryOrFailJob,
} from "@app/infrastructure/dispatcher/stages/dispatcher-persistence.service";
import { EngineJobStatus } from "@app/infrastructure/engine/engine.constants";
import type { EngineGatewayError } from "@app/infrastructure/engine/engine.interface";
import type { EngineJob } from "@app/infrastructure/engine/engine.types";
import { JobStatus } from "@app/modules/jobs/job.constants";
import type { Job } from "@app/modules/jobs/job.types";
import { changesFrom, watchJob } from "@app/modules/jobs/job-changes";
import { Duration, Effect, Option, Schedule, Stream } from "effect";

/**
 * Handles a successful remote response and reports whether it is terminal.
 *
 * @param {Job} job - Running platform job.
 * @param {EngineJob} remoteJob - Decoded upstream response.
 * @param {DispatcherWorkerDependencies} dependencies - Worker dependencies.
 * @return {JobObservation<boolean>} True for terminal states.
 */
const handleRemoteJob = (
  job: Job,
  remoteJob: EngineJob,
  dependencies: DispatcherWorkerDependencies,
): JobObservation<boolean> => {
  switch (remoteJob.status) {
    case EngineJobStatus.cancelled:
      return persistRemoteCancellation(job, dependencies).pipe(Effect.as(true));
    case EngineJobStatus.failed:
      return persistRemoteFailure(job, remoteJob, dependencies).pipe(
        Effect.as(true),
      );
    case EngineJobStatus.succeeded:
      return persistCompletedJob(job, remoteJob, dependencies).pipe(
        Effect.catchTag(
          ErrorTag.storage,
          (_error: StorageError): Effect.Effect<void, DatabaseError> =>
            persistStorageFailure(job, dependencies),
        ),
        Effect.as(true),
      );
    default:
      return Effect.succeed(false);
  }
};

/**
 * Handles a disconnected or rejected upstream stream.
 *
 * @param {Job} job - Running platform job.
 * @param {DispatcherObservation} context - Event connection state.
 * @param {DispatcherWorkerDependencies} dependencies - Worker dependencies.
 * @param {EngineGatewayError} error - Failure on the subscribed connection.
 * @return {JobObservation<void>} Reconnection or durable state change.
 */
const handleStreamFailure = (
  job: Job,
  context: DispatcherObservation,
  dependencies: DispatcherWorkerDependencies,
  error: EngineGatewayError,
): JobObservation<void> =>
  Effect.gen(
    /**
     * Applies the engine failure policy to a disconnected job.
     * @return {Effect.fn.Return<void, DatabaseError | StorageError>} Recovery.
     */
    function* handleStreamFailureEffect(): Effect.fn.Return<
      void,
      DatabaseError | StorageError
    > {
      // Temporarily busy engines can still serve work after heating up.
      if (error._tag === ErrorTag.engineBusy) {
        return yield* observeRemoteJob(job, context, dependencies);
      }
      if (error._tag === ErrorTag.engineJobNotFound) {
        yield* Effect.logWarning(DispatcherMessage.remoteJobLost, {
          engineId: context.engine.id,
          jobId: job.id,
          remoteJobId: context.remoteJobId,
        });
        // Requeuing a job the caller cancelled would redo the very work they
        // asked to stop, so an unbound cancellation is honoured as terminal.
        return yield* job.cancelRequested
          ? persistRemoteCancellation(job, dependencies)
          : retryOrFailJob(job, dependencies);
      }
      yield* dependencies.pool.recordFailure(context.engine.id);
      const failures: number =
        context.consecutiveFailures + DispatcherObservationSetting.firstFailure;
      if (failures >= context.engine.circuitBreaker.failureThreshold) {
        yield* Effect.logWarning(DispatcherMessage.streamDeferred, {
          engineId: context.engine.id,
          errorMessage: error.message,
          errorTag: error._tag,
          jobId: job.id,
          remoteJobId: context.remoteJobId,
        });
        return;
      }
      yield* observeRemoteJob(
        job,
        { ...context, consecutiveFailures: failures },
        dependencies,
      );
    },
  );

/**
 * Renews the lease while a long-lived remote subscription owns the job.
 * @param {Job} job - Running platform job.
 * @param {DispatcherWorkerDependencies} dependencies - Worker dependencies.
 * @return {Effect.Effect<void, DatabaseError>} Ends when ownership is lost.
 */
const maintainLease = (
  job: Job,
  dependencies: DispatcherWorkerDependencies,
): Effect.Effect<void, DatabaseError> =>
  Effect.sleep(
    Duration.seconds(
      dependencies.config.queue.leaseSeconds /
        DispatcherObservationSetting.leaseRenewalParts,
    ),
  ).pipe(
    Effect.zipRight(
      createLeaseDeadline(dependencies.config.queue.leaseSeconds),
    ),
    Effect.flatMap(
      (deadline: string): Effect.Effect<boolean, DatabaseError> =>
        dependencies.repository.renewLease(job.id, deadline),
    ),
    Effect.flatMap(
      (owned: boolean): Effect.Effect<void, DatabaseError> =>
        owned ? maintainLease(job, dependencies) : Effect.void,
    ),
  );

/**
 * Sends cancellation when the local repository commits a request.
 * @param {Job} job - Running platform job.
 * @param {DispatcherObservation} context - Engine and remote identity.
 * @param {DispatcherWorkerDependencies} dependencies - Worker dependencies.
 * @return {RemoteWork<void>} Finishes on a terminal cancellation result.
 */
const forwardCancellation = (
  job: Job,
  context: DispatcherObservation,
  dependencies: DispatcherWorkerDependencies,
): RemoteWork<void> =>
  changesFrom(
    (changed: VoidFunction): VoidFunction => watchJob(job.id, changed),
  ).pipe(
    Stream.mapEffect(() => dependencies.repository.getById(job.id)),
    Stream.filter(
      (current: Option.Option<Job>): boolean =>
        Option.isSome(current) && current.value.cancelRequested,
    ),
    Stream.runHead,
    Effect.flatMap(() =>
      Effect.suspend(() =>
        dependencies.gateway.cancel(context.engine, context.remoteJobId),
      ).pipe(
        Effect.retry({
          schedule: Schedule.spaced(
            Duration.millis(dependencies.config.queue.pollIntervalMs),
          ),
          /**
           * Retries a cancellation after a temporary refusal.
           * @param {EngineGatewayError} error - Remote cancellation failure.
           * @return {boolean} Whether the engine is still busy.
           */
          while: (error: EngineGatewayError): boolean =>
            error._tag === ErrorTag.engineBusy,
        }),
      ),
    ),
    Effect.flatMap(
      (frame: EngineJob): Effect.Effect<void, DatabaseError | StorageError> =>
        handleRemoteJob(job, frame, dependencies).pipe(
          Effect.flatMap(
            (terminal: boolean): Effect.Effect<void> =>
              terminal ? Effect.void : Effect.never,
          ),
        ),
    ),
  );

/**
 * Persists one frame against the current durable job.
 * @param {Job} job - Running platform job when observation began.
 * @param {EngineJob} frame - Current state emitted by the engine.
 * @param {DispatcherObservation} context - Engine and remote identity.
 * @param {DispatcherWorkerDependencies} dependencies - Worker services.
 * @param {RemoteStreamState} state - This connection's progress and outcome.
 * @return {RemoteWork<boolean>} Whether this connection should keep reading.
 */
const applyEngineFrame = (
  job: Job,
  frame: EngineJob,
  context: DispatcherObservation,
  dependencies: DispatcherWorkerDependencies,
  state: RemoteStreamState,
): RemoteWork<boolean> =>
  dependencies.repository.getById(job.id).pipe(
    Effect.flatMap((current: Option.Option<Job>): RemoteWork<boolean> => {
      if (
        Option.isNone(current) ||
        current.value.status !== JobStatus.running
      ) {
        state.active = false;
        return Effect.succeed(false);
      }
      state.received = true;
      return dependencies.pool.recordSuccess(context.engine.id).pipe(
        Effect.zipRight(persistProgress(current.value, frame, dependencies)),
        Effect.zipRight(handleRemoteJob(current.value, frame, dependencies)),
        Effect.map((terminal: boolean): boolean => {
          state.active = !terminal;
          return state.active;
        }),
      );
    }),
  );

/**
 * Classifies a failed connection and resumes the same durable remote job.
 * @param {Job} job - Platform job that owns the remote generation.
 * @param {DispatcherObservation} context - Stream recovery state.
 * @param {DispatcherWorkerDependencies} dependencies - Worker services.
 * @param {RemoteStreamState} state - Last connection's progress and outcome.
 * @param {DatabaseError | StorageError | EngineGatewayError} error - Failure.
 * @return {Effect.Effect<void, DatabaseError | StorageError>} Recovery work.
 */
const recoverConnection = (
  job: Job,
  context: DispatcherObservation,
  dependencies: DispatcherWorkerDependencies,
  state: RemoteStreamState,
  error: DatabaseError | StorageError | EngineGatewayError,
): Effect.Effect<void, DatabaseError | StorageError> =>
  error._tag === ErrorTag.database || error._tag === ErrorTag.storage
    ? Effect.fail(error)
    : Effect.sleep(
        Duration.millis(dependencies.config.queue.pollIntervalMs),
      ).pipe(
        Effect.zipRight(dependencies.repository.getById(job.id)),
        Effect.flatMap(
          (
            current: Option.Option<Job>,
          ): Effect.Effect<void, DatabaseError | StorageError> =>
            Option.isSome(current) && current.value.status === JobStatus.running
              ? handleStreamFailure(
                  current.value,
                  state.received
                    ? {
                        ...context,
                        consecutiveFailures:
                          DispatcherObservationSetting.initialFailures,
                      }
                    : context,
                  dependencies,
                  error,
                )
              : Effect.void,
        ),
      );

/**
 * Stops the engine stream after terminal settlement or lost lease ownership.
 * @param {Job} job - Running platform job.
 * @param {DispatcherObservation} context - Engine and remote identity.
 * @param {DispatcherWorkerDependencies} dependencies - Worker services.
 * @param {Stream.Stream<EngineJob, EngineGatewayError>} remote - Engine feed.
 * @return {Effect.Effect<void, DatabaseError | StorageError>} Terminal work.
 */
const followRemoteStream = (
  job: Job,
  context: DispatcherObservation,
  dependencies: DispatcherWorkerDependencies,
  remote: Stream.Stream<EngineJob, EngineGatewayError>,
): Effect.Effect<void, DatabaseError | StorageError> =>
  Effect.suspend((): Effect.Effect<void, DatabaseError | StorageError> => {
    const state: RemoteStreamState = { active: true, received: false };
    const read: RemoteWork<void> = remote.pipe(
      Stream.runForEachWhile(
        (frame: EngineJob): RemoteWork<boolean> =>
          applyEngineFrame(job, frame, context, dependencies, state),
      ),
      Effect.zipRight(
        Effect.suspend(
          (): RemoteWork<void> =>
            state.active
              ? Effect.fail(
                  new EngineUnavailableError({
                    engineId: context.engine.id,
                    message: DispatcherMessage.streamEnded,
                  }),
                )
              : Effect.void,
        ),
      ),
    );
    return Effect.raceFirst(
      Effect.raceFirst(read, maintainLease(job, dependencies)),
      forwardCancellation(job, context, dependencies),
    ).pipe(
      Effect.catchAll(
        (
          error: DatabaseError | StorageError | EngineGatewayError,
        ): Effect.Effect<void, DatabaseError | StorageError> =>
          recoverConnection(job, context, dependencies, state, error),
      ),
    );
  });

/**
 * Observes a submitted engine job until a terminal state is durable.
 *
 * @param {Job} job - Running platform job.
 * @param {DispatcherObservation} context - Remote subscription state.
 * @param {DispatcherWorkerDependencies} dependencies - Worker dependencies.
 * @return {JobObservation<void>} Remote job lifecycle.
 */
const observeRemoteJob = (
  job: Job,
  context: DispatcherObservation,
  dependencies: DispatcherWorkerDependencies,
): JobObservation<void> =>
  Effect.gen(
    /**
     * Confirms the job lease before opening the native connection.
     * @return {Effect.fn.Return<void, DatabaseError | StorageError>} Work.
     */
    function* observeRemoteJobEffect(): Effect.fn.Return<
      void,
      DatabaseError | StorageError
    > {
      const current: Option.Option<Job> =
        yield* dependencies.repository.getById(job.id);
      if (Option.isNone(current) || current.value.status !== JobStatus.running)
        return;
      const lease: string = yield* createLeaseDeadline(
        dependencies.config.queue.leaseSeconds,
      );
      if (!(yield* dependencies.repository.renewLease(job.id, lease))) return;
      yield* followRemoteStream(
        current.value,
        context,
        dependencies,
        dependencies.gateway.observe(
          context.engine,
          context.remoteJobId,
          job.request,
        ),
      );
    },
  );

export { handleRemoteJob, observeRemoteJob };
