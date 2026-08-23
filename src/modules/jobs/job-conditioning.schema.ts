import { JobSchemaLimits } from "@app/modules/jobs/job.constants";
import type {
  JobControlNet,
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
  JobImageReferenceSchema,
  JobIpAdapterSchema,
  JobReferenceImagesSchema,
  JobStrengthSchema,
};
