import { JobSchemaLimits } from "@app/modules/jobs/job.constants";
import type {
  JobControlNet,
  JobControlNetSelection,
  JobControlNets,
  JobImageReference,
  JobIpAdapter,
} from "@app/modules/jobs/job.types";
import { Schema } from "effect";

/**
 * Image conditioning fragments of the public generation request.
 *
 * Every image arrives as a reference rather than a payload: the bytes were
 * uploaded and validated once, so a job body stays small enough to persist in
 * the queue and the same image can condition several generations.
 */

/** Conditioning strength shared by ControlNet and IP-Adapter. */
const ConditioningStrengthSchema: Schema.Schema<number> = Schema.Number.pipe(
  Schema.between(JobSchemaLimits.strengthMin, JobSchemaLimits.strengthMax),
);

/** Reference to one image already uploaded to the platform. */
const JobImageReferenceSchema: Schema.Schema<JobImageReference> = Schema.Struct(
  {
    imageId: Schema.NonEmptyString,
  },
);

/** Spatial conditioning through a ControlNet the engine loaded at launch. */
const JobControlNetSchema: Schema.Schema<JobControlNet> = Schema.Struct({
  image: JobImageReferenceSchema,
  strength: Schema.optionalWith(ConditioningStrengthSchema, { exact: true }),
});

/** One named ControlNet guide in a simultaneous conditioning request. */
const JobControlNetSelectionSchema: Schema.Schema<JobControlNetSelection> =
  Schema.Struct({
    image: JobImageReferenceSchema,
    model: Schema.NonEmptyString,
    promptPriority: Schema.optionalWith(Schema.Boolean, { exact: true }),
    strength: ConditioningStrengthSchema,
  });

/** Ordered guides with no fixed number of entries. */
const JobControlNetsSchema: Schema.Schema<JobControlNets> =
  Schema.NonEmptyArray(JobControlNetSelectionSchema);

/** Style conditioning through an IP-Adapter the engine loaded at launch. */
const JobIpAdapterSchema: Schema.Schema<JobIpAdapter> = Schema.Struct({
  image: JobImageReferenceSchema,
  strength: Schema.optionalWith(ConditioningStrengthSchema, { exact: true }),
});

/** Denoising strength applied to an input image, bounded to a fraction. */
const JobStrengthSchema: Schema.Schema<number> = ConditioningStrengthSchema;

/** Reference images consumed by editing models, bounded by the public schema. */
const JobReferenceImagesSchema: Schema.Schema<readonly JobImageReference[]> =
  Schema.Array(JobImageReferenceSchema).pipe(
    Schema.maxItems(JobSchemaLimits.referenceImageCountMax),
  );

export {
  ConditioningStrengthSchema,
  JobControlNetSchema,
  JobControlNetsSchema,
  JobImageReferenceSchema,
  JobIpAdapterSchema,
  JobReferenceImagesSchema,
  JobStrengthSchema,
};
