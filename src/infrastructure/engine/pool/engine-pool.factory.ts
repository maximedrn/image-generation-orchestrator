import type { PlatformConfig } from "@app/core/config/config.types";
import { EngineNumeric } from "@app/infrastructure/engine/engine.constants";
import type { EnginePoolShape } from "@app/infrastructure/engine/engine.interface";
import type {
  EngineReservation,
  EngineRuntimeState,
  EngineView,
} from "@app/infrastructure/engine/engine.types";
import {
  type EngineReservationState,
  recordEngineFailure,
  recordEngineSuccess,
  releaseEngineReservation,
  reserveEngine,
  reserveEngineById,
  toEngineViews,
} from "@app/infrastructure/engine/pool/engine-pool.helpers";
import { publishQueue } from "@app/modules/jobs/job-changes";
import { Clock, Duration, Effect, type Option, Ref } from "effect";

/**
 * Reads public engine scheduler views from the atomic state reference.
 *
 * @param {PlatformConfig} config - Runtime platform configuration.
 * @param {Ref.Ref<ReadonlyMap<string, EngineRuntimeState>>} stateRef - State.
 * @return {Effect.Effect<readonly EngineView[]>} Public scheduler views.
 */
const listEngines = (
  config: PlatformConfig,
  stateRef: Ref.Ref<ReadonlyMap<string, EngineRuntimeState>>,
): Effect.Effect<readonly EngineView[]> =>
  Ref.get(stateRef).pipe(
    Effect.map(
      (
        states: ReadonlyMap<string, EngineRuntimeState>,
      ): readonly EngineView[] => toEngineViews(config, states),
    ),
  );

/**
 * Records one upstream failure against an engine circuit breaker.
 *
 * @param {PlatformConfig} config - Runtime platform configuration.
 * @param {Ref.Ref<ReadonlyMap<string, EngineRuntimeState>>} stateRef - Scheduler state.
 * @param {string} engineId - Engine identifier.
 * @return {Effect.Effect<void>} Atomic state update.
 */
const markEngineFailure = (
  config: PlatformConfig,
  stateRef: Ref.Ref<ReadonlyMap<string, EngineRuntimeState>>,
  engineId: string,
): Effect.Effect<void> =>
  Effect.gen(
    /**
     * Publishes a queue wake-up at the newly opened circuit's deadline.
     * @return {Effect.fn.Return<void>} Records the failure and its wake-up.
     */
    function* scheduleCircuitRecovery(): Effect.fn.Return<void> {
      const now: number = yield* Clock.currentTimeMillis;
      const delay: number = yield* Ref.modify(
        stateRef,
        (
          states: ReadonlyMap<string, EngineRuntimeState>,
        ): readonly [number, ReadonlyMap<string, EngineRuntimeState>] => {
          const next: ReadonlyMap<string, EngineRuntimeState> =
            recordEngineFailure(config, states, engineId, now);
          const deadline: number = next.get(engineId)?.openUntilEpochMs ?? now;
          return [deadline - now, next];
        },
      );
      if (delay > EngineNumeric.noCooldownDelay) {
        yield* Effect.forkDaemon(
          Effect.sleep(Duration.millis(delay)).pipe(
            Effect.zipRight(Effect.sync(publishQueue)),
          ),
        );
      }
    },
  );

/**
 * Records one successful probe or request for an engine.
 *
 * @param {Ref.Ref<ReadonlyMap<string, EngineRuntimeState>>} stateRef - Scheduler state.
 * @param {string} engineId - Engine identifier.
 * @return {Effect.Effect<void>} Atomic state update.
 */
const markEngineSuccess = (
  stateRef: Ref.Ref<ReadonlyMap<string, EngineRuntimeState>>,
  engineId: string,
): Effect.Effect<void> =>
  Ref.update(
    stateRef,
    (
      states: ReadonlyMap<string, EngineRuntimeState>,
    ): ReadonlyMap<string, EngineRuntimeState> =>
      recordEngineSuccess(states, engineId),
  );

/**
 * Releases one scheduler capacity reservation.
 *
 * @param {Ref.Ref<ReadonlyMap<string, EngineRuntimeState>>} stateRef - Scheduler state.
 * @param {string} engineId - Engine identifier.
 * @return {Effect.Effect<void>} Atomic state update.
 */
const releaseEngine = (
  stateRef: Ref.Ref<ReadonlyMap<string, EngineRuntimeState>>,
  engineId: string,
): Effect.Effect<void> =>
  Ref.update(
    stateRef,
    (
      states: ReadonlyMap<string, EngineRuntimeState>,
    ): ReadonlyMap<string, EngineRuntimeState> =>
      releaseEngineReservation(states, engineId),
  );

/**
 * Applies a selection to one scheduler snapshot.
 *
 * @param {ReadonlyMap<string, EngineRuntimeState>} states - Current state.
 * @param {number} nowEpochMs - Current time used for circuit deadlines.
 * @return {EngineReservationState} Reservation and updated snapshot.
 */
type EngineReservationAttempt = (
  states: ReadonlyMap<string, EngineRuntimeState>,
  nowEpochMs: number,
) => EngineReservationState;

/**
 * Reads the clock and applies a reservation atomically.
 *
 * @param {Ref.Ref<ReadonlyMap<string, EngineRuntimeState>>} stateRef - Scheduler state.
 * @param {EngineReservationAttempt} reserve - Selection to apply.
 * @return {Effect.Effect<Option.Option<EngineReservation>>} Atomic reservation.
 */
const reserveEngineSlot = (
  stateRef: Ref.Ref<ReadonlyMap<string, EngineRuntimeState>>,
  reserve: EngineReservationAttempt,
): Effect.Effect<Option.Option<EngineReservation>> =>
  Clock.currentTimeMillis.pipe(
    Effect.flatMap(
      (nowEpochMs: number): Effect.Effect<Option.Option<EngineReservation>> =>
        Ref.modify(
          stateRef,
          (
            states: ReadonlyMap<string, EngineRuntimeState>,
          ): EngineReservationState => reserve(states, nowEpochMs),
        ),
    ),
  );

/**
 * Builds the atomic in-memory scheduler implementation.
 *
 * @param {PlatformConfig} config - Resolved platform configuration.
 * @param {Ref.Ref<ReadonlyMap<string, EngineRuntimeState>>} stateRef - State reference.
 * @return {EnginePoolShape} Scheduler implementation.
 */
const createEnginePool = (
  config: PlatformConfig,
  stateRef: Ref.Ref<ReadonlyMap<string, EngineRuntimeState>>,
): EnginePoolShape => ({
  list: (): Effect.Effect<readonly EngineView[]> =>
    listEngines(config, stateRef),
  recordFailure: (engineId: string): Effect.Effect<void> =>
    markEngineFailure(config, stateRef, engineId),
  recordSuccess: (engineId: string): Effect.Effect<void> =>
    markEngineSuccess(stateRef, engineId),
  release: (engineId: string): Effect.Effect<void> =>
    releaseEngine(stateRef, engineId),
  reserve: (model: string): Effect.Effect<Option.Option<EngineReservation>> =>
    reserveEngineSlot(
      stateRef,
      (
        states: ReadonlyMap<string, EngineRuntimeState>,
        nowEpochMs: number,
      ): EngineReservationState =>
        reserveEngine(config, states, model, nowEpochMs),
    ),
  reserveById: (
    engineId: string,
    model: string,
  ): Effect.Effect<Option.Option<EngineReservation>> =>
    reserveEngineSlot(
      stateRef,
      (
        states: ReadonlyMap<string, EngineRuntimeState>,
        nowEpochMs: number,
      ): EngineReservationState =>
        reserveEngineById(config, states, engineId, model, nowEpochMs),
    ),
});

export {
  createEnginePool,
  listEngines,
  markEngineFailure,
  markEngineSuccess,
  releaseEngine,
};
