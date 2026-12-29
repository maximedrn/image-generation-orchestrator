import type { DatabaseError } from "@app/core/errors/error.types";
import { DatabaseMessage } from "@app/infrastructure/database/database.constants";
import type { CallbackRow } from "@app/infrastructure/database/database.schema";
import {
  callbackDeliveries,
  results,
} from "@app/infrastructure/database/database.schema";
import type {
  PlatformDatabase,
  PlatformTransaction,
} from "@app/infrastructure/database/database.types";
import { EarliestDelivery } from "@app/infrastructure/database/repository/callbacks/callback-repository-sql.constants";
import { runDatabase } from "@app/infrastructure/database/repository/jobs/job-repository.helpers";
import {
  DeliveryBatch,
  DeliveryState,
} from "@app/infrastructure/notifier/notifier.constants";
import type {
  CallbackDelivery,
  DeliverySettlement,
} from "@app/infrastructure/notifier/notifier.types";
import {
  buildPayload,
  serializePayload,
} from "@app/infrastructure/notifier/notifier-payload.helpers";
import { JobStatus } from "@app/modules/jobs/job.constants";
import type { JobStatusValue } from "@app/modules/jobs/job.types";
import { isTerminalJobStatus } from "@app/modules/jobs/job.utils";
import { and, asc, eq, inArray, isNull, lte, or } from "drizzle-orm";
import { Effect, Option, Predicate } from "effect";

/** What a terminal transition knows about the job it just ended. */
interface TerminalJob {
  readonly callbackUrl: string | null;
  readonly id: string;
  readonly status: JobStatusValue;
}

/**
 * Writes the callback a job owes, in the transaction that made it terminal.
 *
 * Same transaction, deliberately. A row written afterwards is a row a crash can
 * lose, and the failure it leaves behind is the worst kind: a job whose result
 * exists and whose caller is never told, indistinguishable to them from a job
 * that is still running.
 *
 * Does nothing when the job did not ask to be told, and nothing when the
 * transition was not terminal -- a job going back to `queued` for a retry has
 * no outcome yet.
 *
 * @param {PlatformTransaction} transaction - The caller's open transaction.
 * @param {TerminalJob} job - The job as the transition left it.
 * @param {string} nowIso - Effect-clock timestamp of the transition.
 * @param {string} publicBaseUrl - Address the receiver reaches results at.
 * @returns {void} Nothing.
 */
const enqueueDelivery = (
  transaction: PlatformTransaction,
  job: TerminalJob,
  nowIso: string,
  publicBaseUrl: string,
): void => {
  if (Predicate.isNullable(job.callbackUrl)) return;
  if (!isTerminalJobStatus(job.status)) return;
  // One identifier, used by the row and by the body inside it. The receiver
  // deduplicates on what is in the body, so the two drifting apart would make
  // the stored row name an event nobody could ever match it to.
  const eventId: string = crypto.randomUUID();
  const indexes: readonly number[] = transaction
    .select({ index: results.index })
    .from(results)
    .where(eq(results.jobId, job.id))
    .orderBy(asc(results.index))
    .all()
    .map((row: { readonly index: number }): number => row.index);
  transaction
    .insert(callbackDeliveries)
    .values({
      attempt: 0,
      createdAt: nowIso,
      eventId,
      jobId: job.id,
      // Due immediately. The sender's next pass picks it up, which keeps the
      // network out of the transaction that ended the job.
      nextAttemptAt: nowIso,
      payloadJson: serializePayload(
        buildPayload({
          eventId,
          failed: job.status === JobStatus.failed,
          jobId: job.id,
          occurredAt: nowIso,
          publicBaseUrl,
          resultIndexes: indexes,
          status: job.status,
        }),
      ),
      state: DeliveryState.pending,
      updatedAt: nowIso,
      url: job.callbackUrl,
    })
    // A job has one terminal outcome and is owed one callback. If a row is
    // somehow already there, the transition still succeeds rather than rolling
    // back the very state change that is the point of this transaction.
    .onConflictDoNothing()
    .run();
};

/**
 * Claims every delivery that is due, leasing them to one sender.
 *
 * The lease is what stops two senders posting the same event. A row whose
 * lease has expired is claimable again, which is what makes a sender that died
 * mid-POST recoverable rather than leaving the row stuck forever.
 *
 * The claim is an update guarded on the same predicate the select used, so two
 * senders racing cannot both take a row: only one update matches.
 *
 * @param {PlatformDatabase} database - Typed Drizzle database.
 * @param {string} nowIso - Current time.
 * @param {string} leaseUntil - When this claim expires.
 * @returns {Effect.Effect<readonly CallbackDelivery[], DatabaseError>} Claimed work.
 */
const claimDueDeliveries = (
  database: PlatformDatabase,
  nowIso: string,
  leaseUntil: string,
): Effect.Effect<readonly CallbackDelivery[], DatabaseError> =>
  runDatabase(
    DatabaseMessage.claimDueDeliveries,
    (): readonly CallbackDelivery[] =>
      database
        .update(callbackDeliveries)
        .set({ claimedUntil: leaseUntil, updatedAt: nowIso })
        .where(
          and(
            eq(callbackDeliveries.state, DeliveryState.pending),
            lte(callbackDeliveries.nextAttemptAt, nowIso),
            or(
              isNull(callbackDeliveries.claimedUntil),
              lte(callbackDeliveries.claimedUntil, nowIso),
            ),
            // Bounded, because the sender attempts a claimed batch
            // concurrently. Claiming every due row after a long outage would
            // open one socket per row in a single tick.
            inArray(
              callbackDeliveries.eventId,
              database
                .select({ eventId: callbackDeliveries.eventId })
                .from(callbackDeliveries)
                .where(
                  and(
                    eq(callbackDeliveries.state, DeliveryState.pending),
                    lte(callbackDeliveries.nextAttemptAt, nowIso),
                    or(
                      isNull(callbackDeliveries.claimedUntil),
                      lte(callbackDeliveries.claimedUntil, nowIso),
                    ),
                  ),
                )
                .orderBy(asc(callbackDeliveries.nextAttemptAt))
                .limit(DeliveryBatch),
            ),
          ),
        )
        .returning()
        .all()
        .map(toDelivery),
  );

/**
 * Records what became of one attempt.
 *
 * Always clears the lease: whichever way the attempt went, this sender is no
 * longer holding the row.
 *
 * @param {PlatformDatabase} database - Typed Drizzle database.
 * @param {DeliverySettlement} settlement - Outcome to persist.
 * @param {string} nowIso - Current time.
 * @returns {Effect.Effect<void, DatabaseError>} Persistence effect.
 */
const settleDelivery = (
  database: PlatformDatabase,
  settlement: DeliverySettlement,
  nowIso: string,
): Effect.Effect<void, DatabaseError> =>
  runDatabase(DatabaseMessage.settleDelivery, (): void => {
    database
      .update(callbackDeliveries)
      .set({
        attempt: settlement.attempt,
        claimedUntil: null,
        lastError: settlement.lastError ?? null,
        nextAttemptAt: settlement.nextAttemptAt ?? nowIso,
        state: settlement.state,
        updatedAt: nowIso,
      })
      .where(eq(callbackDeliveries.eventId, settlement.eventId))
      .run();
  });

/**
 * Decodes a stored row into what the sender works with.
 *
 * @param {CallbackRow} row - Raw stored row.
 * @returns {CallbackDelivery} Delivery the sender can attempt.
 */
const toDelivery = (row: CallbackRow): CallbackDelivery => ({
  attempt: row.attempt,
  eventId: row.eventId,
  jobId: row.jobId,
  payload: row.payloadJson,
  url: row.url,
});

/**
 * Finds the first time a pending callback can be acquired by a sender.
 * @param {PlatformDatabase} database - Typed callback storage.
 * @return {Effect.Effect<Option.Option<string>, DatabaseError>} UTC deadline.
 */
const nextDeliveryDue = (
  database: PlatformDatabase,
): Effect.Effect<Option.Option<string>, DatabaseError> =>
  runDatabase(DatabaseMessage.claimDueDeliveries, (): Option.Option<string> => {
    const row: { due: string | null } | undefined = database
      .select({ due: EarliestDelivery })
      .from(callbackDeliveries)
      .where(eq(callbackDeliveries.state, DeliveryState.pending))
      .get();
    return Option.fromNullable(row?.due);
  });

export type { TerminalJob };
export {
  claimDueDeliveries,
  enqueueDelivery,
  nextDeliveryDue,
  settleDelivery,
  toDelivery,
};
