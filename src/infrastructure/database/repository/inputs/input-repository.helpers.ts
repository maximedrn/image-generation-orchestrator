import type { DatabaseError } from "@app/core/errors/error.types";
import { DatabaseMessage } from "@app/infrastructure/database/database.constants";
import type { InputRow } from "@app/infrastructure/database/database.schema";
import {
  inputs,
  jobInputs,
  jobs,
} from "@app/infrastructure/database/database.schema";
import type { PlatformDatabase } from "@app/infrastructure/database/database.types";
import { runDatabase } from "@app/infrastructure/database/repository/jobs/job-repository.helpers";
import type { InputImage } from "@app/modules/images/image.types";
import { JobStatus } from "@app/modules/jobs/job.constants";
import { and, asc, eq, inArray, lt, notInArray } from "drizzle-orm";
import { Effect, Option } from "effect";

/**
 * Converts a raw input row into the domain representation.
 *
 * The Drizzle schema already produces the domain field names, so this only
 * narrows the row to the shape the rest of the platform consumes.
 *
 * @param {InputRow} row - Row selected through the Drizzle schema.
 * @returns {InputImage} Domain input metadata.
 */
const toInputImage = (row: InputRow): InputImage => ({
  createdAt: row.createdAt,
  height: row.height,
  id: row.id,
  mimeType: row.mimeType,
  path: row.path,
  sha256: row.sha256,
  sizeBytes: row.sizeBytes,
  width: row.width,
});

/**
 * Registers one published upload.
 *
 * @param {PlatformDatabase} database - Typed Drizzle database.
 * @param {InputImage} image - Durable upload metadata.
 * @returns {Effect.Effect<void, DatabaseError>} Insertion effect.
 */
const createInput = (
  database: PlatformDatabase,
  image: InputImage,
): Effect.Effect<void, DatabaseError> =>
  runDatabase(DatabaseMessage.insertInput, (): void => {
    database.insert(inputs).values(image).run();
  });

/**
 * Reads one registered upload.
 *
 * @param {PlatformDatabase} database - Typed Drizzle database.
 * @param {string} id - Upload identifier.
 * @returns {Effect.Effect<Option.Option<InputImage>, DatabaseError>} Optional metadata.
 */
const getInputById = (
  database: PlatformDatabase,
  id: string,
): Effect.Effect<Option.Option<InputImage>, DatabaseError> =>
  runDatabase(DatabaseMessage.readInput, (): InputRow | undefined =>
    database.select().from(inputs).where(eq(inputs.id, id)).get(),
  ).pipe(Effect.map(Option.fromNullable), Effect.map(Option.map(toInputImage)));

/**
 * Records which uploads a job references.
 *
 * Written as part of admission so retention and the dispatcher both read the
 * association from one place instead of re-walking a stored request body.
 *
 * @param {PlatformDatabase} database - Typed Drizzle database.
 * @param {string} jobId - Owning job identifier.
 * @param {readonly string[]} imageIds - Referenced upload identifiers.
 * @returns {Effect.Effect<void, DatabaseError>} Insertion effect.
 */
const linkJobInputs = (
  database: PlatformDatabase,
  jobId: string,
  imageIds: readonly string[],
): Effect.Effect<void, DatabaseError> =>
  imageIds.length === 0
    ? Effect.void
    : runDatabase(DatabaseMessage.linkJobInputs, (): void => {
        database
          .insert(jobInputs)
          .values(imageIds.map((imageId: string) => ({ imageId, jobId })))
          .onConflictDoNothing()
          .run();
      });

/**
 * Lists the uploads one job references, in a stable order.
 *
 * @param {PlatformDatabase} database - Typed Drizzle database.
 * @param {string} jobId - Owning job identifier.
 * @returns {Effect.Effect<readonly InputImage[], DatabaseError>} Referenced uploads.
 */
const listJobInputs = (
  database: PlatformDatabase,
  jobId: string,
): Effect.Effect<readonly InputImage[], DatabaseError> =>
  runDatabase(DatabaseMessage.listJobInputs, (): readonly InputImage[] =>
    database
      .select()
      .from(inputs)
      .innerJoin(jobInputs, eq(jobInputs.imageId, inputs.id))
      .where(eq(jobInputs.jobId, jobId))
      .orderBy(asc(inputs.id))
      .all()
      .map(
        (row: { readonly inputs: InputRow }): InputImage =>
          toInputImage(row.inputs),
      ),
  );

/**
 * Lists uploads past the retention cutoff that no unfinished job still needs.
 *
 * Age alone is not enough: a queued job may reference an image uploaded long
 * before an engine became free, and deleting it would fail the job at
 * submission rather than at admission.
 *
 * @param {PlatformDatabase} database - Typed Drizzle database.
 * @param {string} cutoff - ISO instant before which an upload may be removed.
 * @returns {Effect.Effect<readonly InputImage[], DatabaseError>} Removable uploads.
 */
const listExpiredInputs = (
  database: PlatformDatabase,
  cutoff: string,
): Effect.Effect<readonly InputImage[], DatabaseError> =>
  runDatabase(DatabaseMessage.listExpiredInputs, (): readonly InputImage[] => {
    const reserved = database
      .select({ imageId: jobInputs.imageId })
      .from(jobInputs)
      .innerJoin(jobs, eq(jobs.id, jobInputs.jobId))
      .where(
        and(
          inArray(jobs.status, [JobStatus.queued, JobStatus.running]),
          eq(jobInputs.imageId, inputs.id),
        ),
      );
    return database
      .select()
      .from(inputs)
      .where(and(lt(inputs.createdAt, cutoff), notInArray(inputs.id, reserved)))
      .all()
      .map(toInputImage);
  });

/**
 * Deletes the registry rows of uploads whose files have been removed.
 *
 * @param {PlatformDatabase} database - Typed Drizzle database.
 * @param {readonly string[]} ids - Upload identifiers to forget.
 * @returns {Effect.Effect<void, DatabaseError>} Deletion effect.
 */
const deleteInputs = (
  database: PlatformDatabase,
  ids: readonly string[],
): Effect.Effect<void, DatabaseError> =>
  ids.length === 0
    ? Effect.void
    : runDatabase(DatabaseMessage.deleteExpiredInputs, (): void => {
        database.delete(inputs).where(inArray(inputs.id, ids)).run();
        database.delete(jobInputs).where(inArray(jobInputs.imageId, ids)).run();
      });

export {
  createInput,
  deleteInputs,
  getInputById,
  linkJobInputs,
  listExpiredInputs,
  listJobInputs,
  toInputImage,
};
