/**
 * biome-ignore-all lint/suspicious/noBitwiseOperators: image headers pack their
 * dimensions into bit fields, so reading them is bit arithmetic by definition.
 * The alternative is a decoding dependency for a fixed handful of bytes.
 */

import {
  ImageProbe,
  ImageSignature,
  JpegNonFrameMarker,
  WebpChunk,
} from "@app/infrastructure/storage/storage.constants";
import { OutputFormat } from "@app/modules/jobs/job.constants";
import type { OutputFormatValue } from "@app/modules/jobs/job.types";
import { Option } from "effect";

/**
 * Container and pixel dimensions read from an uploaded image header.
 *
 * The format is read from the bytes rather than from the declared media type:
 * a caller controls the header it sends, and the platform stores the file under
 * the extension it claims. Deriving both from the payload keeps them honest.
 */
interface ProbedImage {
  readonly format: OutputFormatValue;
  readonly height: number;
  readonly width: number;
}

/**
 * Reports whether a byte sequence appears at one offset.
 *
 * @param {Uint8Array} bytes - Uploaded payload.
 * @param {readonly number[]} signature - Expected bytes.
 * @param {number} offset - Position the signature should start at.
 * @returns {boolean} `true` when every byte matches.
 */
const hasSignature = (
  bytes: Uint8Array,
  signature: readonly number[],
  offset: number,
): boolean =>
  bytes.byteLength >= offset + signature.length &&
  signature.every(
    (byte: number, index: number): boolean => bytes[offset + index] === byte,
  );

/**
 * Reads a four-character chunk identifier as ASCII.
 *
 * @param {Uint8Array} bytes - Uploaded payload.
 * @param {number} offset - Position of the identifier.
 * @returns {string} Decoded identifier.
 */
const readChunkIdentifier = (bytes: Uint8Array, offset: number): string =>
  String.fromCharCode(
    ...bytes.slice(offset, offset + ImageProbe.webpChunkLength),
  );

/**
 * Reads a little-endian 24-bit integer.
 *
 * @param {Uint8Array} bytes - Uploaded payload.
 * @param {number} offset - Position of the least significant byte.
 * @returns {number} Decoded value.
 */
const readUint24 = (bytes: Uint8Array, offset: number): number =>
  (bytes[offset] ?? 0) |
  ((bytes[offset + 1] ?? 0) << 8) |
  ((bytes[offset + 2] ?? 0) << 16);

/**
 * Reads the dimensions from a PNG `IHDR` chunk.
 *
 * @param {Uint8Array} bytes - Uploaded payload.
 * @param {DataView} view - View over the same payload.
 * @returns {Option.Option<ProbedImage>} Dimensions when the payload is a PNG.
 */
const probePng = (
  bytes: Uint8Array,
  view: DataView,
): Option.Option<ProbedImage> =>
  hasSignature(bytes, ImageSignature.png, 0) &&
  bytes.byteLength >= ImageProbe.pngHeaderBytes
    ? Option.some({
        format: OutputFormat.png,
        height: view.getUint32(ImageProbe.pngHeightOffset),
        width: view.getUint32(ImageProbe.pngWidthOffset),
      })
    : Option.none();

/**
 * Reports whether a JPEG marker introduces a start-of-frame segment.
 *
 * @param {number} marker - Marker byte following the `0xFF` prefix.
 * @returns {boolean} `true` for a frame header carrying the dimensions.
 */
const isJpegFrameMarker = (marker: number): boolean =>
  marker >= ImageProbe.jpegFrameMarkerStart &&
  marker <= ImageProbe.jpegFrameMarkerEnd &&
  !JpegNonFrameMarker.includes(marker);

/**
 * Walks JPEG segments to the first frame header, which carries the dimensions.
 *
 * @param {Uint8Array} bytes - Uploaded payload.
 * @param {DataView} view - View over the same payload.
 * @returns {Option.Option<ProbedImage>} Dimensions when the payload is a JPEG.
 */
const probeJpeg = (
  bytes: Uint8Array,
  view: DataView,
): Option.Option<ProbedImage> => {
  if (!hasSignature(bytes, ImageSignature.jpeg, 0)) return Option.none();
  let cursor: number = ImageProbe.jpegFirstSegmentOffset;
  while (cursor + ImageProbe.jpegDimensionBytes <= bytes.byteLength) {
    // Segments may be separated by fill bytes, which are `0xFF` repeated, so a
    // byte that does not open one is skipped rather than treated as a length.
    const opensSegment: boolean = bytes[cursor] === ImageProbe.jpegMarkerPrefix;
    const marker: number = opensSegment ? (bytes[cursor + 1] ?? 0) : 0;
    if (opensSegment && isJpegFrameMarker(marker)) {
      return Option.some({
        format: OutputFormat.jpeg,
        height: view.getUint16(cursor + ImageProbe.jpegHeightOffset),
        width: view.getUint16(cursor + ImageProbe.jpegWidthOffset),
      });
    }
    cursor += opensSegment
      ? ImageProbe.jpegFirstSegmentOffset +
        view.getUint16(cursor + ImageProbe.jpegLengthOffset)
      : 1;
  }
  return Option.none();
};

/**
 * Reads the canvas dimensions of a lossless WebP bit-stream.
 *
 * @param {Uint8Array} bytes - Uploaded payload.
 * @returns {ProbedImage} Decoded dimensions.
 */
const readLosslessWebp = (bytes: Uint8Array): ProbedImage => {
  const first: number = bytes[ImageProbe.webpLosslessOffset] ?? 0;
  const second: number = bytes[ImageProbe.webpLosslessOffset + 1] ?? 0;
  const third: number = bytes[ImageProbe.webpLosslessOffset + 2] ?? 0;
  const fourth: number = bytes[ImageProbe.webpLosslessOffset + 3] ?? 0;
  return {
    format: OutputFormat.webp,
    height:
      (((second >> 6) | (third << 2) | (fourth << 10)) &
        ImageProbe.webpDimensionMask) +
      1,
    width: ((first | (second << 8)) & ImageProbe.webpDimensionMask) + 1,
  };
};

/**
 * Reads the dimensions of a WebP, whichever of the three chunk layouts it uses.
 *
 * @param {Uint8Array} bytes - Uploaded payload.
 * @param {DataView} view - View over the same payload.
 * @returns {Option.Option<ProbedImage>} Dimensions when the payload is a WebP.
 */
const probeWebp = (
  bytes: Uint8Array,
  view: DataView,
): Option.Option<ProbedImage> => {
  const isWebp: boolean =
    hasSignature(bytes, ImageSignature.riff, 0) &&
    hasSignature(bytes, ImageSignature.webp, ImageProbe.webpFormatOffset) &&
    bytes.byteLength >= ImageProbe.webpHeaderBytes;
  if (!isWebp) return Option.none();
  const chunk: string = readChunkIdentifier(bytes, ImageProbe.webpChunkOffset);
  if (chunk === WebpChunk.lossless) return Option.some(readLosslessWebp(bytes));
  if (chunk === WebpChunk.extended) {
    return Option.some({
      format: OutputFormat.webp,
      height: readUint24(bytes, ImageProbe.webpExtendedHeightOffset) + 1,
      width: readUint24(bytes, ImageProbe.webpExtendedWidthOffset) + 1,
    });
  }
  return chunk === WebpChunk.lossy
    ? Option.some({
        format: OutputFormat.webp,
        height:
          view.getUint16(ImageProbe.webpLossyHeightOffset, true) &
          ImageProbe.webpDimensionMask,
        width:
          view.getUint16(ImageProbe.webpLossyWidthOffset, true) &
          ImageProbe.webpDimensionMask,
      })
    : Option.none();
};

/**
 * Identifies an uploaded payload and reads its pixel dimensions.
 *
 * @param {Uint8Array} bytes - Uploaded payload.
 * @returns {Option.Option<ProbedImage>} Format and dimensions, or absent.
 */
const probeImage = (bytes: Uint8Array): Option.Option<ProbedImage> => {
  const view: DataView = new DataView(
    bytes.buffer,
    bytes.byteOffset,
    bytes.byteLength,
  );
  return probePng(bytes, view).pipe(
    Option.orElse((): Option.Option<ProbedImage> => probeJpeg(bytes, view)),
    Option.orElse((): Option.Option<ProbedImage> => probeWebp(bytes, view)),
    Option.filter(
      (probed: ProbedImage): boolean => probed.height > 0 && probed.width > 0,
    ),
  );
};

export type { ProbedImage };
export {
  hasSignature,
  isJpegFrameMarker,
  probeImage,
  probeJpeg,
  probePng,
  probeWebp,
  readChunkIdentifier,
  readLosslessWebp,
  readUint24,
};
