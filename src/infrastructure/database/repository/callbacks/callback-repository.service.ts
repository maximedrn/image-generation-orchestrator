import type { DatabaseError } from "@app/core/errors/error.types";
import { ServiceTag } from "@app/core/runtime/service.constants";
import { DatabaseService } from "@app/infrastructure/database/database.service";
import type {
  DatabaseServiceShape,
  PlatformDatabase,
} from "@app/infrastructure/database/database.types";
import {
  claimDueDeliveries,
  nextDeliveryDue,
  settleDelivery,
} from "@app/infrastructure/database/repository/callbacks/callback-repository.helpers";
import type { CallbackRepositoryShape } from "@app/infrastructure/notifier/notifier.interface";
import { Effect, type Option } from "effect";

/**
 * Builds the Drizzle implementation of the callback outbox port.
 *
 * Separate from the job repository even though both sit on one database: the
 * sender has no business reaching a job's state, and the dispatcher has none
 * reaching a delivery's. Enqueueing is the one place the two meet, and it lives
 * with the transition that causes it.
 *
 * @param {PlatformDatabase} database - Typed Drizzle database.
 * @returns {CallbackRepositoryShape} Effectful outbox implementation.
 */
const createCallbackRepository = (
  database: PlatformDatabase,
): CallbackRepositoryShape => ({
  claimDue: claimDueDeliveries.bind(undefined, database),
  /**
   * Determines when a sender can next claim a delivery.
   * @return {Effect.Effect<Option.Option<string>, DatabaseError>} UTC deadline.
   */
  nextDue: (): Effect.Effect<Option.Option<string>, DatabaseError> =>
    nextDeliveryDue(database),
  settle: settleDelivery.bind(undefined, database),
});

/** Durable callback outbox persistence. */
class CallbackRepository extends Effect.Service<CallbackRepository>()(
  ServiceTag.callbackRepository,
  {
    effect: DatabaseService.pipe(
      Effect.map(
        (service: DatabaseServiceShape): CallbackRepositoryShape =>
          createCallbackRepository(service.database),
      ),
    ),
  },
) {}

export { CallbackRepository, createCallbackRepository };
