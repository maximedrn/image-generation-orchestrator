import {
  JobMessage,
  JobMode,
  JobStatus,
} from "@app/modules/jobs/job.constants";
import type {
  ImageToImageRequest,
  InpaintRequest,
  JobCreateRequest,
  JobStatusValue,
  TextToImageRequest,
} from "@app/modules/jobs/job.types";
import {
  JobImageReferenceSchema,
  JobStrengthSchema,
} from "@app/modules/jobs/job-conditioning.schema";
import { JobCommonFields } from "@app/modules/jobs/job-sampling.schema";
import { Predicate, Schema } from "effect";

/** Effect Schema for a persisted job status. */
const JobStatusSchema: Schema.Schema<JobStatusValue> = Schema.Literal(
  JobStatus.cancelled,
  JobStatus.failed,
  JobStatus.queued,
  JobStatus.running,
  JobStatus.succeeded,
);

/**
 * Generation conditioned on the prompt alone.
 *
 * `mode` is optional on this member only, which is what keeps the contract
 * backwards compatible: a body written before modes existed, and every request
 * already sitting in the durable queue, still decodes as text-to-image.
 */
const TextToImageRequestSchema: Schema.Schema<TextToImageRequest> =
  Schema.Struct({
    ...JobCommonFields,
    mode: Schema.optionalWith(Schema.Literal(JobMode.textToImage), {
      exact: true,
    }),
  });

/** Generation conditioned on an existing image. */
const ImageToImageRequestSchema: Schema.Schema<ImageToImageRequest> =
  Schema.Struct({
    ...JobCommonFields,
    image: JobImageReferenceSchema,
    mode: Schema.Literal(JobMode.imageToImage),
    strength: Schema.optionalWith(JobStrengthSchema, { exact: true }),
  });

/** Generation that repaints only the masked region of an existing image. */
const InpaintRequestSchema: Schema.Schema<InpaintRequest> = Schema.Struct({
  ...JobCommonFields,
  image: JobImageReferenceSchema,
  mask: JobImageReferenceSchema,
  mode: Schema.Literal(JobMode.inpaint),
  strength: Schema.optionalWith(JobStrengthSchema, { exact: true }),
});

/**
 * Effect Schema for an explicit public generation request.
 *
 * A union rather than one struct with conditional fields: `image` is mandatory
 * for image-to-image and `mask` for inpainting, and only a union can say so
 * without the service re-checking what the schema already accepted.
 */
const JobCreateRequestSchema: Schema.Schema<
  JobCreateRequest,
  JobCreateRequest
> = Schema.Union(
  ImageToImageRequestSchema,
  InpaintRequestSchema,
  TextToImageRequestSchema,
).pipe(
  Schema.filter((request: JobCreateRequest): boolean | string => {
    if (Predicate.isUndefined(request.controlNets)) return true;
    if (request.mode !== JobMode.inpaint) return JobMessage.controlNetsMode;
    if (Predicate.isNotUndefined(request.controlNet)) {
      return JobMessage.controlNetsConflict;
    }
    return (
      Predicate.isUndefined(request.hires) ||
      JobMessage.controlNetsHiresConflict
    );
  }),
);

export {
  ImageToImageRequestSchema,
  InpaintRequestSchema,
  JobCreateRequestSchema,
  JobStatusSchema,
  TextToImageRequestSchema,
};
