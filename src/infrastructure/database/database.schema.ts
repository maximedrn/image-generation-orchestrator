import {
  CallbackColumn,
  ColumnMode,
  IdempotencyColumn,
  IndexName,
  InputColumn,
  JobColumn,
  JobInputColumn,
  ResultColumn,
  TableName,
} from "@app/infrastructure/database/database.constants";
import {
  index,
  integer,
  // biome-ignore lint/suspicious/noDeprecatedImports: overload.
  primaryKey,
  sqliteTable,
  text,
  uniqueIndex,
} from "drizzle-orm/sqlite-core";

/** Attempt counter carried by a freshly admitted job. */
const InitialAttempt: number = 0;

/** Cancellation flag carried by a freshly admitted job. */
const InitialCancelRequested: boolean = false;

/**
 * Progress sequence carried by a job nothing has happened to yet.
 *
 * Zero is what a subscriber starts from, so it doubles as "nothing to report":
 * a queued job produces no frame because no frame would be newer than what the
 * subscriber already assumes.
 */
const InitialProgressSequence: number = 0;

/**
 * Spent idempotency keys, and what each was spent on.
 *
 * One row per key, written in the transaction that admits the job it names.
 * The hash is what tells a retry from a mistake: the same key with the same
 * request is a caller resending, and with a different one it is a caller
 * reusing a key they should not have.
 *
 * Only the digest is kept. Two hashes being equal is the whole question, and
 * the requests behind them are never compared -- so neither has to be stored a
 * second time.
 */
const idempotencyKeys = sqliteTable(
  TableName.idempotency,
  {
    createdAt: text(IdempotencyColumn.createdAt).notNull(),
    jobId: text(IdempotencyColumn.jobId).notNull(),
    key: text(IdempotencyColumn.key).notNull(),
    requestHash: text(IdempotencyColumn.requestHash).notNull(),
    // Who the key belongs to, as a digest of the credential they presented.
    // Part of the primary key, so one caller's key cannot answer another
    // caller's submission -- which today is a distinction without a
    // difference, because the platform has a single shared credential, and
    // the day it does not is the day this stops being free to have.
    scope: text(IdempotencyColumn.scope).notNull(),
  },
  (table) => [primaryKey({ columns: [table.scope, table.key] })],
);

/**
 * Terminal outcomes owed to a caller, one row per job that asked to be told.
 *
 * The row is the durable intent. It is written in the same transaction as the
 * transition that made the job terminal, so a crash between "the job failed"
 * and "the caller was told" cannot happen: either both are committed or
 * neither is. A sender process reads this table and is the only thing that
 * talks to the network.
 *
 * The payload is frozen here rather than rebuilt per attempt. What the caller
 * is owed is the outcome as it stood when the job ended, and rebuilding it
 * later would let a retention pass that removed a result quietly change the
 * body between attempt one and attempt four.
 */
const callbackDeliveries = sqliteTable(
  TableName.callbacks,
  {
    attempt: integer(CallbackColumn.attempt).notNull().default(InitialAttempt),
    // Held by whichever sender is mid-flight. A row whose lease has expired is
    // claimable again, which is what makes a sender that died mid-POST
    // recoverable rather than a permanently stuck row.
    claimedUntil: text(CallbackColumn.claimedUntil),
    createdAt: text(CallbackColumn.createdAt).notNull(),
    // The identifier inside the signed body. Minted once, reused by every
    // attempt: the receiver deduplicates on it, so a retry carrying a fresh one
    // would be admitted as new work and settle the same job twice.
    eventId: text(CallbackColumn.eventId).primaryKey(),
    jobId: text(CallbackColumn.jobId).notNull(),
    lastError: text(CallbackColumn.lastError),
    nextAttemptAt: text(CallbackColumn.nextAttemptAt).notNull(),
    payloadJson: text(CallbackColumn.payloadJson).notNull(),
    state: text(CallbackColumn.state).notNull(),
    updatedAt: text(CallbackColumn.updatedAt).notNull(),
    url: text(CallbackColumn.url).notNull(),
  },
  (table) => [
    index(IndexName.callbacksDue).on(table.state, table.nextAttemptAt),
    // A job has exactly one terminal outcome, so it is owed exactly one
    // callback. Declared unique so that guarantee is the database's rather than
    // a property of every caller remembering to check.
    uniqueIndex(IndexName.callbacksJob).on(table.jobId),
  ],
);

/** Durable job queue. One row per admitted generation request. */
const jobs = sqliteTable(
  TableName.jobs,
  {
    attempt: integer(JobColumn.attempt).notNull().default(InitialAttempt),
    // Copied out of the request at admission rather than read back out of it.
    // The transition that ends a job already returns this row, so keeping the
    // URL here is what lets it decide whether anything is owed without
    // decoding a stored request body on the write path.
    callbackUrl: text(JobColumn.callbackUrl),
    cancelRequested: integer(JobColumn.cancelRequested, {
      mode: ColumnMode.boolean,
    })
      .notNull()
      .default(InitialCancelRequested),
    cost: integer(JobColumn.cost).notNull(),
    createdAt: text(JobColumn.createdAt).notNull(),
    engineId: text(JobColumn.engineId),
    errorCode: text(JobColumn.errorCode),
    errorMessage: text(JobColumn.errorMessage),
    id: text(JobColumn.id).primaryKey(),
    leaseUntil: text(JobColumn.leaseUntil),
    model: text(JobColumn.model),
    // Advanced by every durable change to the job, not only by a sampling
    // step. A client orders frames by this and discards anything not greater
    // than what it has seen, so a job that failed before sampling began has to
    // be distinguishable from one that never started -- which it would not be
    // if only progress moved the number. It is a column rather than a counter
    // because a counter resets on restart, and a client that had reached 12
    // would then discard everything the platform sent it, forever.
    progressSequence: integer(JobColumn.progressSequence)
      .notNull()
      .default(InitialProgressSequence),
    progressStep: integer(JobColumn.progressStep),
    progressSteps: integer(JobColumn.progressSteps),
    remoteJobId: text(JobColumn.remoteJobId),
    requestJson: text(JobColumn.requestJson).notNull(),
    startedAt: text(JobColumn.startedAt),
    status: text(JobColumn.status).notNull(),
    updatedAt: text(JobColumn.updatedAt).notNull(),
  },
  (table) => [
    index(IndexName.jobsQueue).on(table.status, table.createdAt, table.id),
    index(IndexName.jobsRunningLease).on(table.status, table.leaseUntil),
    index(IndexName.jobsModelStatus).on(table.model, table.status),
  ],
);

/** Metadata of every generated artefact persisted by the result storage. */
const results = sqliteTable(
  TableName.results,
  {
    index: integer(ResultColumn.index).notNull(),
    jobId: text(ResultColumn.jobId).notNull(),
    mimeType: text(ResultColumn.mimeType).notNull(),
    path: text(ResultColumn.path).notNull(),
    sha256: text(ResultColumn.sha256).notNull(),
    sizeBytes: integer(ResultColumn.sizeBytes).notNull(),
  },
  (table) => [primaryKey({ columns: [table.jobId, table.index] })],
);

/** Registry of every image uploaded as generation input. */
const inputs = sqliteTable(
  TableName.inputs,
  {
    createdAt: text(InputColumn.createdAt).notNull(),
    height: integer(InputColumn.height).notNull(),
    id: text(InputColumn.id).primaryKey(),
    mimeType: text(InputColumn.mimeType).notNull(),
    path: text(InputColumn.path).notNull(),
    sha256: text(InputColumn.sha256).notNull(),
    sizeBytes: integer(InputColumn.sizeBytes).notNull(),
    width: integer(InputColumn.width).notNull(),
  },
  (table) => [index(IndexName.inputsCreated).on(table.createdAt)],
);

/**
 * Images each job references, recorded when the job is admitted.
 *
 * Retention reads this to keep an input alive while a job still needs it, and
 * the dispatcher reads it to know exactly which files to materialise, neither
 * of which should depend on walking a stored request body.
 */
const jobInputs = sqliteTable(
  TableName.jobInputs,
  {
    imageId: text(JobInputColumn.imageId).notNull(),
    jobId: text(JobInputColumn.jobId).notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.jobId, table.imageId] }),
    index(IndexName.jobInputsImage).on(table.imageId),
  ],
);

/** Raw callback delivery row exactly as Drizzle selects it. */
type CallbackRow = typeof callbackDeliveries.$inferSelect;

/** Raw input image row exactly as Drizzle selects it. */
type InputRow = typeof inputs.$inferSelect;

/** Raw job row exactly as Drizzle selects it. */
type JobRow = typeof jobs.$inferSelect;

/** Raw result row exactly as Drizzle selects it. */
type ResultRow = typeof results.$inferSelect;

export type { CallbackRow, InputRow, JobRow, ResultRow };
export {
  callbackDeliveries,
  idempotencyKeys,
  inputs,
  jobInputs,
  jobs,
  results,
};
