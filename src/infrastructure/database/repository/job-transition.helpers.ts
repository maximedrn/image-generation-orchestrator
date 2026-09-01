import { OptionalJobField } from "@app/infrastructure/database/database.constants";
import { jobs } from "@app/infrastructure/database/database.schema";
import type {
  JobTransition,
  JobTransitionChanges,
} from "@app/modules/jobs/job.types";
import { type SQL, sql } from "drizzle-orm";
import { Option } from "effect";

/**
 * Partial SET clause accepted by a Drizzle update on the jobs table.
 *
 * The sequence is the one column never assigned a literal: it is always read
 * and incremented by the database, so its type here is the expression rather
 * than the number that expression produces.
 */
type JobUpdate = Omit<Partial<typeof jobs.$inferInsert>, "progressSequence"> & {
  readonly progressSequence?: SQL<unknown>;
};

/**
 * Advances the durable progress sequence by one, inside the statement.
 *
 * Read-modify-write in SQL rather than in TypeScript, for the same reason the
 * attempt counter is: two writers racing on one job must produce two numbers,
 * and a value computed from a row read earlier would produce one.
 *
 * @returns {SQL<unknown>} Expression incrementing the stored sequence.
 */
const advanceProgressSequence = (): SQL<unknown> =>
  sql`${jobs.progressSequence} + 1`;

/** Nullable text columns a transition may replace. */
type NullableJobColumn =
  (typeof OptionalJobField)[keyof typeof OptionalJobField];

/** Transition fields mapped one-to-one onto nullable job columns. */
const nullableColumns: readonly NullableJobColumn[] = [
  OptionalJobField.engineId,
  OptionalJobField.errorCode,
  OptionalJobField.errorMessage,
  OptionalJobField.leaseUntil,
  OptionalJobField.remoteJobId,
];

/**
 * Includes one nullable column in the SET clause only when the caller set it.
 *
 * An absent field leaves the column untouched, while an explicit `null` clears
 * it — the distinction the previous conditional SQL had to emulate by hand.
 *
 * @param {JobTransitionChanges} changes - Requested metadata changes.
 * @param {NullableJobColumn} column - Column to consider.
 * @returns {JobUpdate} Empty object or a single-column patch.
 */
const nullableUpdate = (
  changes: JobTransitionChanges,
  column: NullableJobColumn,
): JobUpdate =>
  Object.hasOwn(changes, column) ? { [column]: changes[column] ?? null } : {};

/**
 * Builds the SET clause of one validated job transition.
 *
 * Every transition advances the sequence, including the ones that carry no
 * sampling progress at all. That is what lets a subscriber tell a job that
 * failed before sampling began from one that has not begun: both report no
 * completed steps, and only the sequence says something happened.
 *
 * @param {JobTransition} transition - Requested domain transition.
 * @param {string} nowIso - Effect-clock timestamp supplied by the adapter.
 * @returns {JobUpdate} Partial update applied by Drizzle.
 */
const toJobUpdate = (transition: JobTransition, nowIso: string): JobUpdate => ({
  ...Object.assign(
    {},
    ...nullableColumns.map(
      (column: NullableJobColumn): JobUpdate =>
        nullableUpdate(transition.changes, column),
    ),
  ),
  ...Option.match(Option.fromNullable(transition.changes.cancelRequested), {
    onNone: (): JobUpdate => ({}),
    onSome: (cancelRequested: boolean): JobUpdate => ({ cancelRequested }),
  }),
  progressSequence: advanceProgressSequence(),
  status: transition.to,
  updatedAt: nowIso,
});

export type { JobUpdate, NullableJobColumn };
export { advanceProgressSequence, nullableUpdate, toJobUpdate };
