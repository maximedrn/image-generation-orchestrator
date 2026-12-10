import type { ProbedImage } from "@app/infrastructure/storage/image-probe.helpers";
import { probeImage } from "@app/infrastructure/storage/image-probe.helpers";
import { OutputFormat } from "@app/modules/jobs/job.constants";
import { Option, Schema } from "effect";

/** Control guide selections supported by the private annotator. */
const GuideMode = { all: "all", pose: "pose" } as const;

/** Query accepted by the image guide endpoint. */
const GuideQuerySchema = Schema.Struct({
  guides: Schema.Literal(GuideMode.all, GuideMode.pose),
});

/** Decoded annotation query. */
type GuideQuery = typeof GuideQuerySchema.Type;

/** Selected annotation operation. */
type GuideModeValue = GuideQuery["guides"];

/** Decoded result with only the guides requested by the caller. */
interface ImageGuides {
  readonly depth?: string;
  readonly pose: string | null;
  readonly softedge?: string;
}

/**
 * Decodes base64 to inspect the guide's image container.
 * @param {unknown} value - Encoded guide.
 * @return {Option.Option<Uint8Array>} Decoded bytes on valid base64.
 */
const decodeGuideBytes: (value: unknown) => Option.Option<Uint8Array> =
  Schema.decodeUnknownOption(Schema.Uint8ArrayFromBase64);

/** A base64 guide carrying a readable PNG image header. */
const GuidePngSchema = Schema.NonEmptyString.pipe(
  Schema.filter((value: string): boolean =>
    Option.exists(
      Option.flatMap(decodeGuideBytes(value), probeImage),
      (image: ProbedImage): boolean => image.format === OutputFormat.png,
    ),
  ),
);

/** A photo with no detected person has no pose guide. */
const PoseField = Schema.NullOr(GuidePngSchema);

/** Annotator JSON returned when only pose was requested. */
const PoseGuideJsonSchema = Schema.parseJson(
  Schema.Struct({ pose: PoseField }),
);

/** Annotator JSON containing the complete guide collection. */
const AllGuidesJsonSchema = Schema.parseJson(
  Schema.Struct({
    depth: GuidePngSchema,
    pose: PoseField,
    softedge: GuidePngSchema,
  }),
);

export type { GuideModeValue, GuideQuery, ImageGuides };
export {
  AllGuidesJsonSchema,
  GuideMode,
  GuideQuerySchema,
  PoseGuideJsonSchema,
};
