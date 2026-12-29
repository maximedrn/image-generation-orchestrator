import { ConfigService } from "@app/core/config/config.service";
import type {
  CallbacksConfig,
  PlatformConfig,
} from "@app/core/config/config.types";
import type { DatabaseError } from "@app/core/errors/error.types";
import { EffectConcurrency } from "@app/core/runtime/runtime.constants";
import { ServiceTag } from "@app/core/runtime/service.constants";
import { CallbackRepository } from "@app/infrastructure/database/repository/callbacks/callback-repository.service";
import {
  DeliveryState,
  NotifierMessage,
} from "@app/infrastructure/notifier/notifier.constants";
import type {
  CallbackRepositoryShape,
  NotifierShape,
} from "@app/infrastructure/notifier/notifier.interface";
import type {
  CallbackDelivery,
  DeliveryOutcome,
} from "@app/infrastructure/notifier/notifier.types";
import { DeliveryOutcomeKind } from "@app/infrastructure/notifier/notifier.types";
import {
  attemptDelivery,
  settlementFor,
} from "@app/infrastructure/notifier/notifier-attempt.helpers";
import { runWhenDue } from "@app/modules/jobs/job-changes";
import { HttpClient } from "@effect/platform";
import { DateTime, Duration, Effect, Schedule } from "effect";

/** Everything one sender iteration needs. */
interface NotifierDependencies {
  readonly client: HttpClient.HttpClient;
  readonly config: CallbacksConfig;
  readonly repository: CallbackRepositoryShape;
}

/**
 * Attempts one owed callback and records what happened.
 *
 * @param {CallbackDelivery} delivery - Claimed row.
 * @param {NotifierDependencies} dependencies - Sender dependencies.
 * @returns {Effect.Effect<void, DatabaseError>} Attempt and settlement.
 */
const deliverOne = (
  delivery: CallbackDelivery,
  dependencies: NotifierDependencies,
): Effect.Effect<void, DatabaseError> =>
  Effect.gen(function* deliverOneEffect() {
    const outcome: DeliveryOutcome = yield* attemptDelivery(
      dependencies.client,
      dependencies.config,
      delivery,
    );
    const now: DateTime.Utc = yield* DateTime.now;
    const settlement = settlementFor(
      delivery,
      outcome,
      dependencies.config,
      DateTime.toEpochMillis(now),
    );
    yield* dependencies.repository.settle(settlement, DateTime.formatIso(now));
    if (outcome.kind === DeliveryOutcomeKind.acknowledged) return;
    yield* settlement.state === DeliveryState.exhausted
      ? Effect.logError(
          outcome.kind === DeliveryOutcomeKind.refused
            ? NotifierMessage.refused
            : NotifierMessage.exhausted,
          {
            attempt: settlement.attempt,
            eventId: delivery.eventId,
            jobId: delivery.jobId,
            reason: outcome.reason,
          },
        )
      : Effect.logWarning(NotifierMessage.attemptFailed, {
          attempt: settlement.attempt,
          eventId: delivery.eventId,
          jobId: delivery.jobId,
          reason: outcome.reason,
        });
  });

/**
 * Claims every due delivery and attempts them together.
 *
 * Concurrent, because one unreachable receiver holding a connection open for
 * the full timeout must not delay the callbacks owed to every other caller.
 * They are independent HTTP requests to independent hosts.
 *
 * @param {NotifierDependencies} dependencies - Sender dependencies.
 * @returns {Effect.Effect<void, DatabaseError>} One sender iteration.
 */
const drainOnce = (
  dependencies: NotifierDependencies,
): Effect.Effect<void, DatabaseError> =>
  Effect.gen(function* drainOnceEffect() {
    const now: DateTime.Utc = yield* DateTime.now;
    // The lease outlives the request timeout, so a slow receiver cannot make a
    // second sender think this row was abandoned while the first is still
    // waiting on it -- which would deliver the same event twice.
    const leaseUntil: string = DateTime.formatIso(
      DateTime.addDuration(
        now,
        Duration.seconds(dependencies.config.timeoutSeconds * 2),
      ),
    );
    const due: readonly CallbackDelivery[] =
      yield* dependencies.repository.claimDue(
        DateTime.formatIso(now),
        leaseUntil,
      );
    yield* Effect.forEach(
      due,
      (delivery: CallbackDelivery): Effect.Effect<void, DatabaseError> =>
        deliverOne(delivery, dependencies),
      { concurrency: EffectConcurrency.unbounded, discard: true },
    );
  });

/**
 * Contains repository failures so one bad pass does not stop the loop.
 *
 * @param {NotifierDependencies} dependencies - Sender dependencies.
 * @returns {Effect.Effect<void>} Safe sender step.
 */
const safeDrainOnce = (
  dependencies: NotifierDependencies,
): Effect.Effect<void> =>
  drainOnce(dependencies).pipe(
    Effect.catchAll(
      (error: DatabaseError): Effect.Effect<void> =>
        Effect.logError(NotifierMessage.iterationFailed, {
          errorTag: error._tag,
        }),
    ),
  );

/**
 * Builds the long-lived sender.
 *
 * A deployment with no signing secret runs no loop at all. It can have no
 * pending rows, because a submission carrying a callback URL is refused at
 * admission, and a loop that could only ever send unsigned deliveries is worse
 * than none.
 *
 * @param {NotifierDependencies} dependencies - Sender dependencies.
 * @returns {NotifierShape} Long-running sender.
 */
const createNotifier = (dependencies: NotifierDependencies): NotifierShape => ({
  run:
    dependencies.config.secret.length === 0
      ? Effect.logInfo(NotifierMessage.unsigned)
      : runWhenDue(
          drainOnce(dependencies).pipe(
            Effect.zipRight(dependencies.repository.nextDue()),
          ),
        ).pipe(
          Effect.tapError(
            (error: DatabaseError): Effect.Effect<void> =>
              Effect.logError(NotifierMessage.iterationFailed, {
                errorTag: error._tag,
              }),
          ),
          Effect.retry(
            Schedule.spaced(
              Duration.millis(dependencies.config.pollIntervalMs),
            ),
          ),
          Effect.orDie,
        ),
});

/** Durable callback sender started with the application runtime. */
class Notifier extends Effect.Service<Notifier>()(ServiceTag.notifier, {
  scoped: Effect.gen(function* notifierService() {
    const config: PlatformConfig = yield* ConfigService;
    const notifier: NotifierShape = createNotifier({
      client: yield* HttpClient.HttpClient,
      config: config.callbacks,
      repository: yield* CallbackRepository,
    });
    yield* Effect.forkScoped(notifier.run);
    return notifier;
  }),
}) {}

export type { NotifierDependencies };
export { createNotifier, deliverOne, drainOnce, Notifier, safeDrainOnce };
