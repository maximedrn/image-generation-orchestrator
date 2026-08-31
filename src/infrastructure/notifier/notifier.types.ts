import type { DeliveryStateValue } from "@app/infrastructure/notifier/notifier.constants";
import type { JobStatusValue } from "@app/modules/jobs/job.types";

/**
 * One owed callback, as the sender works with it.
 *
 * `payload` is the exact string that was signed and sent, not an object to be
 * re-serialized. The signature covers bytes, and a body rebuilt from a parsed
 * object between two attempts would differ in key order or whitespace and
 * verify against nothing.
 */
interface CallbackDelivery {
  readonly attempt: number;
  readonly eventId: string;
  readonly jobId: string;
  readonly payload: string;
  readonly url: string;
}

/** The body a receiver is sent, before it is serialized. */
interface CallbackPayload {
  readonly error?: string;
  readonly eventId: string;
  readonly jobId: string;
  readonly occurredAt: string;
  readonly resultUrls?: readonly string[];
  readonly type: JobStatusValue;
}

/**
 * What became of one delivery attempt.
 *
 * Three outcomes rather than a boolean, because "not delivered" splits into
 * two answers that must be handled differently: a receiver that is down should
 * be tried again, and one that refused the body should not.
 */
type DeliveryOutcome =
  | { readonly kind: typeof DeliveryOutcomeKind.acknowledged }
  | {
      readonly kind: typeof DeliveryOutcomeKind.refused;
      readonly reason: string;
    }
  | {
      readonly kind: typeof DeliveryOutcomeKind.retryable;
      readonly reason: string;
    };

/** Discriminants of a delivery attempt's outcome. */
const DeliveryOutcomeKind = {
  acknowledged: "acknowledged",
  refused: "refused",
  retryable: "retryable",
} as const;

/** Row shape the sender persists back after an attempt. */
interface DeliverySettlement {
  readonly attempt: number;
  readonly eventId: string;
  readonly lastError?: string;
  readonly nextAttemptAt?: string;
  readonly state: DeliveryStateValue;
}

export type {
  CallbackDelivery,
  CallbackPayload,
  DeliveryOutcome,
  DeliverySettlement,
};
export { DeliveryOutcomeKind };
