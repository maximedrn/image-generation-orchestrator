import type { DatabaseError } from "@app/core/errors/error.types";
import type {
  CallbackDelivery,
  DeliverySettlement,
} from "@app/infrastructure/notifier/notifier.types";
import type { Effect } from "effect";

/** Vendor-neutral port over the durable callback outbox. */
interface CallbackRepositoryShape {
  readonly claimDue: (
    nowIso: string,
    leaseUntil: string,
  ) => Effect.Effect<readonly CallbackDelivery[], DatabaseError>;
  readonly settle: (
    settlement: DeliverySettlement,
    nowIso: string,
  ) => Effect.Effect<void, DatabaseError>;
}

/** Long-running process that drains the outbox. */
interface NotifierShape {
  readonly run: Effect.Effect<void>;
}

export type { CallbackRepositoryShape, NotifierShape };
