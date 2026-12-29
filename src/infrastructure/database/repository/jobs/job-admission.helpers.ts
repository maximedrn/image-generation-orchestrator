import type { DatabaseError } from "@app/core/errors/error.types";
import { DatabaseMessage } from "@app/infrastructure/database/database.constants";
import {
  idempotencyKeys,
  jobs,
} from "@app/infrastructure/database/database.schema";
import type {
  PlatformDatabase,
  PlatformTransaction,
} from "@app/infrastructure/database/database.types";
import { runDatabase } from "@app/infrastructure/database/repository/jobs/job-repository.helpers";
import { AdmissionKind, JobStatus } from "@app/modules/jobs/job.constants";
import type {
  Admission,
  IdempotentRequest,
  Job,
} from "@app/modules/jobs/job.types";
import { and, count, eq } from "drizzle-orm";
import { Effect, Option, Predicate } from "effect";

/**
 * Admitting a job, and the two things that can refuse it.
 *
 * A full queue and a spent key are both decided inside the transaction that
 * inserts. A check made before it is a check two concurrent callers can both
 * pass -- which for capacity would overfill the queue, and for a key would
 * queue the same work twice.
 */

/**
 * Decides what a spent idempotency key means for this submission.
 *
 * Read within the claiming caller's scope, so a key is only ever spent against
 * whoever spent it. Without that, two callers choosing the same string would
 * share one entry and the second would be handed the first's job.
 *
 * Read inside the caller's transaction, alongside the capacity check and the
 * insert. A read before that transaction is a read two identical submissions
 * arriving together can both pass, and both would then queue a job -- which is
 * the exact failure the capacity check is already written this way to avoid.
 *
 * `None` means the key is free, or there was no key: both are "carry on".
 *
 * @param {PlatformTransaction} transaction - The caller's open transaction.
 * @param {IdempotentRequest | undefined} idempotency - The caller's claim.
 * @returns {Option.Option<Admission>} The settled outcome, when the key was
 *   already spent.
 */
const settleClaim = (
  transaction: PlatformTransaction,
  idempotency: IdempotentRequest | undefined,
): Option.Option<Admission> => {
  if (Predicate.isNullable(idempotency)) return Option.none();
  const spent = transaction
    .select({
      jobId: idempotencyKeys.jobId,
      requestHash: idempotencyKeys.requestHash,
    })
    .from(idempotencyKeys)
    .where(
      and(
        eq(idempotencyKeys.scope, idempotency.scope),
        eq(idempotencyKeys.key, idempotency.key),
      ),
    )
    .get();
  if (Predicate.isNullable(spent)) return Option.none();
  return Option.some(
    spent.requestHash === idempotency.requestHash
      ? { jobId: spent.jobId, kind: AdmissionKind.replayed }
      : { kind: AdmissionKind.conflicted },
  );
};

/**
 * Records the key this job was admitted under, if it carried one.
 *
 * @param {PlatformTransaction} transaction - The caller's open transaction.
 * @param {Job} job - The job just inserted.
 * @param {IdempotentRequest | undefined} idempotency - The caller's claim.
 * @returns {void} Nothing.
 */
const recordClaim = (
  transaction: PlatformTransaction,
  job: Job,
  idempotency: IdempotentRequest | undefined,
): void => {
  if (Predicate.isNullable(idempotency)) return;
  transaction
    .insert(idempotencyKeys)
    .values({
      createdAt: job.createdAt,
      jobId: job.id,
      key: idempotency.key,
      requestHash: idempotency.requestHash,
      scope: idempotency.scope,
    })
    .run();
};

/**
 * Inserts a queued job unless the queue is full or the key is already spent.
 *
 * Both refusals are decided inside one transaction with the insert. A check
 * made before it is a check two concurrent callers can both pass, which for
 * capacity would overfill the queue and for a key would queue the same work
 * twice.
 *
 * @param {PlatformDatabase} database - Typed Drizzle database.
 * @param {Job} job - New queued job.
 * @param {number} maxQueuedJobs - Durable queue bound.
 * @param {IdempotentRequest | undefined} idempotency - The caller's retry key
 *   and request hash, when they supplied one.
 * @returns {Effect.Effect<Admission, DatabaseError>} What became of it.
 */
const createJobIfCapacity = (
  database: PlatformDatabase,
  job: Job,
  maxQueuedJobs: number,
  idempotency?: IdempotentRequest,
): Effect.Effect<Admission, DatabaseError> =>
  runDatabase(
    DatabaseMessage.insertQueuedJob,
    (): Admission =>
      database.transaction((transaction): Admission => {
        const spent: Option.Option<Admission> = settleClaim(
          transaction,
          idempotency,
        );
        if (Option.isSome(spent)) return spent.value;
        const queued: number =
          transaction
            .select({ value: count() })
            .from(jobs)
            .where(eq(jobs.status, JobStatus.queued))
            .get()?.value ?? 0;
        if (queued >= maxQueuedJobs) return { kind: AdmissionKind.full };
        transaction
          .insert(jobs)
          .values({
            attempt: job.attempt,
            callbackUrl: job.request.callbackUrl ?? null,
            cancelRequested: job.cancelRequested,
            cost: job.cost,
            createdAt: job.createdAt,
            id: job.id,
            model: job.request.model,
            requestJson: JSON.stringify(job.request),
            status: job.status,
            updatedAt: job.updatedAt,
          })
          .run();
        recordClaim(transaction, job, idempotency);
        return { jobId: job.id, kind: AdmissionKind.accepted };
      }),
  );

export { createJobIfCapacity, recordClaim, settleClaim };
