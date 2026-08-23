import { JobSchemaLimits, OutputFormat } from "@app/modules/jobs/job.constants";
import type {
  JobGuidance,
  JobHires,
  JobLoraSelection,
} from "@app/modules/jobs/job.types";
import {
  JobControlNetSchema,
  JobIpAdapterSchema,
  JobReferenceImagesSchema,
} from "@app/modules/jobs/job-conditioning.schema";
import { Schema } from "effect";

/**
 * Sampling fragments of the public generation request, and the common fields.
 *
 * None of these discriminate a mode: they are the modifiers every request may
 * carry, so the three mode members below assemble the same object and only
 * differ by their image inputs.
 */

/** Guidance scales beyond the primary prompt scale carried by `cfgScale`. */
const GuidanceScaleSchema: Schema.Schema<number> = Schema.Number.pipe(
  Schema.between(JobSchemaLimits.guidanceMin, JobSchemaLimits.guidanceMax),
);

/** Secondary guidance scales, each meaningful only to some architectures. */
const JobGuidanceSchema: Schema.Schema<JobGuidance> = Schema.Struct({
  distilled: Schema.optionalWith(GuidanceScaleSchema, { exact: true }),
  image: Schema.optionalWith(GuidanceScaleSchema, { exact: true }),
});

/** One LoRA selected by the name the model catalog publishes. */
const JobLoraSelectionSchema: Schema.Schema<JobLoraSelection> = Schema.Struct({
  name: Schema.NonEmptyString,
  weight: Schema.Number.pipe(
    Schema.between(
      JobSchemaLimits.loraWeightMin,
      JobSchemaLimits.loraWeightMax,
    ),
  ),
});

/** Second sampling pass run at a larger resolution. */
const JobHiresSchema: Schema.Schema<JobHires> = Schema.Struct({
  denoisingStrength: Schema.optionalWith(
    Schema.Number.pipe(
      Schema.between(JobSchemaLimits.strengthMin, JobSchemaLimits.strengthMax),
    ),
    { exact: true },
  ),
  scale: Schema.optionalWith(
    Schema.Number.pipe(
      Schema.between(
        JobSchemaLimits.hiresScaleMin,
        JobSchemaLimits.hiresScaleMax,
      ),
    ),
    { exact: true },
  ),
  steps: Schema.optionalWith(
    Schema.Int.pipe(
      Schema.between(JobSchemaLimits.stepsMin, JobSchemaLimits.stepsMax),
    ),
    { exact: true },
  ),
  upscaler: Schema.optionalWith(Schema.NonEmptyString, { exact: true }),
});

/**
 * Fields shared by every mode, spread into each member of the request union.
 *
 * Kept as a plain record rather than a schema so the members stay flat structs:
 * a nested "common" object would leak the platform's own decomposition into the
 * public contract.
 */
const JobCommonFields = {
  cfgScale: Schema.Number.pipe(
    Schema.between(JobSchemaLimits.cfgScaleMin, JobSchemaLimits.cfgScaleMax),
  ),
  clipSkip: Schema.optionalWith(
    Schema.Int.pipe(
      Schema.between(JobSchemaLimits.clipSkipMin, JobSchemaLimits.clipSkipMax),
    ),
    { exact: true },
  ),
  controlNet: Schema.optionalWith(JobControlNetSchema, { exact: true }),
  count: Schema.Int.pipe(
    Schema.between(JobSchemaLimits.countMin, JobSchemaLimits.countMax),
  ),
  eta: Schema.optionalWith(
    Schema.Number.pipe(
      Schema.between(JobSchemaLimits.etaMin, JobSchemaLimits.etaMax),
    ),
    { exact: true },
  ),
  guidance: Schema.optionalWith(JobGuidanceSchema, { exact: true }),
  height: Schema.Int.pipe(
    Schema.between(JobSchemaLimits.dimensionMin, JobSchemaLimits.dimensionMax),
  ),
  hires: Schema.optionalWith(JobHiresSchema, { exact: true }),
  ipAdapter: Schema.optionalWith(JobIpAdapterSchema, { exact: true }),
  loras: Schema.optionalWith(
    Schema.Array(JobLoraSelectionSchema).pipe(
      Schema.maxItems(JobSchemaLimits.loraCountMax),
    ),
    { exact: true },
  ),
  model: Schema.NonEmptyString,
  negativePrompt: Schema.optionalWith(Schema.String, { exact: true }),
  outputFormat: Schema.optionalWith(
    Schema.Literal(OutputFormat.jpeg, OutputFormat.png, OutputFormat.webp),
    { exact: true },
  ),
  prompt: Schema.NonEmptyString,
  referenceImages: Schema.optionalWith(JobReferenceImagesSchema, {
    exact: true,
  }),
  sampler: Schema.optionalWith(Schema.NonEmptyString, { exact: true }),
  scheduler: Schema.optionalWith(Schema.NonEmptyString, { exact: true }),
  seed: Schema.optionalWith(Schema.NonNegativeInt, { exact: true }),
  steps: Schema.Int.pipe(
    Schema.between(JobSchemaLimits.stepsMin, JobSchemaLimits.stepsMax),
  ),
  width: Schema.Int.pipe(
    Schema.between(JobSchemaLimits.dimensionMin, JobSchemaLimits.dimensionMax),
  ),
} as const;

export {
  GuidanceScaleSchema,
  JobCommonFields,
  JobGuidanceSchema,
  JobHiresSchema,
  JobLoraSelectionSchema,
};
