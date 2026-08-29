import {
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
} from "drizzle-orm/sqlite-core";

/** Attempt counter carried by a freshly admitted job. */
const InitialAttempt: number = 0;

/** Cancellation flag carried by a freshly admitted job. */
const InitialCancelRequested: boolean = false;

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
const idempotencyKeys = sqliteTable(TableName.idempotency, {
  createdAt: text(IdempotencyColumn.createdAt).notNull(),
  jobId: text(IdempotencyColumn.jobId).notNull(),
  key: text(IdempotencyColumn.key).primaryKey(),
  requestHash: text(IdempotencyColumn.requestHash).notNull(),
});

/** Durable job queue. One row per admitted generation request. */
const jobs = sqliteTable(
  TableName.jobs,
  {
    attempt: integer(JobColumn.attempt).notNull().default(InitialAttempt),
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

/** Raw input image row exactly as Drizzle selects it. */
type InputRow = typeof inputs.$inferSelect;

/** Raw job row exactly as Drizzle selects it. */
type JobRow = typeof jobs.$inferSelect;

/** Raw result row exactly as Drizzle selects it. */
type ResultRow = typeof results.$inferSelect;

export type { InputRow, JobRow, ResultRow };
export { idempotencyKeys, inputs, jobInputs, jobs, results };
