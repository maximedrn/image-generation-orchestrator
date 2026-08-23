/**
 * biome-ignore-all lint/suspicious/noBitwiseOperators: these fixtures pack
 * dimensions into the same bit fields the probe unpacks, so building them is
 * bit arithmetic for the same reason reading them is.
 */

import { describe, expect, test } from "bun:test";
import type { ProbedImage } from "@app/infrastructure/storage/image-probe.helpers";
import { probeImage } from "@app/infrastructure/storage/image-probe.helpers";
import { OutputFormat } from "@app/modules/jobs/job.constants";
import { Option } from "effect";

/**
 * Builds the smallest PNG the probe accepts: signature plus an `IHDR` chunk.
 *
 * @param {number} width - Width to encode.
 * @param {number} height - Height to encode.
 * @returns {Uint8Array} Header-only PNG payload.
 */
const createPng = (width: number, height: number): Uint8Array => {
  const bytes: Uint8Array = new Uint8Array(24);
  bytes.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], 0);
  const view: DataView = new DataView(bytes.buffer);
  view.setUint32(16, width);
  view.setUint32(20, height);
  return bytes;
};

/**
 * Builds a JPEG whose first frame header sits behind one skipped segment.
 *
 * @param {number} width - Width to encode.
 * @param {number} height - Height to encode.
 * @returns {Uint8Array} Header-only JPEG payload.
 */
const createJpeg = (width: number, height: number): Uint8Array => {
  const bytes: Uint8Array = new Uint8Array(24);
  const view: DataView = new DataView(bytes.buffer);
  // SOI, then an APP0 segment of four bytes, then the SOF0 frame header.
  bytes.set([0xff, 0xd8, 0xff, 0xe0], 0);
  view.setUint16(4, 4);
  bytes.set([0xff, 0xc0], 8);
  view.setUint16(10, 11);
  view.setUint16(13, height);
  view.setUint16(15, width);
  return bytes;
};

/**
 * Builds a lossy WebP container carrying the dimensions of its VP8 frame.
 *
 * @param {number} width - Width to encode.
 * @param {number} height - Height to encode.
 * @returns {Uint8Array} Header-only WebP payload.
 */
const createWebp = (width: number, height: number): Uint8Array => {
  const bytes: Uint8Array = new Uint8Array(32);
  const encoder: TextEncoder = new TextEncoder();
  bytes.set(encoder.encode("RIFF"), 0);
  bytes.set(encoder.encode("WEBP"), 8);
  bytes.set(encoder.encode("VP8 "), 12);
  bytes.set([0x9d, 0x01, 0x2a], 23);
  const view: DataView = new DataView(bytes.buffer);
  view.setUint16(26, width, true);
  view.setUint16(28, height, true);
  return bytes;
};

/**
 * Builds a lossless WebP, whose dimensions are packed into a bit field.
 *
 * @param {number} width - Width to encode.
 * @param {number} height - Height to encode.
 * @returns {Uint8Array} Header-only lossless WebP payload.
 */
const createLosslessWebp = (width: number, height: number): Uint8Array => {
  const bytes: Uint8Array = new Uint8Array(32);
  const encoder: TextEncoder = new TextEncoder();
  bytes.set(encoder.encode("RIFF"), 0);
  bytes.set(encoder.encode("WEBP"), 8);
  bytes.set(encoder.encode("VP8L"), 12);
  bytes[20] = 0x2f;
  // 14 bits of width-1, then 14 bits of height-1, little-endian across 4 bytes.
  const packed: number = (width - 1) | ((height - 1) << 14);
  bytes[21] = packed & 0xff;
  bytes[22] = (packed >> 8) & 0xff;
  bytes[23] = (packed >> 16) & 0xff;
  bytes[24] = (packed >> 24) & 0xff;
  return bytes;
};

/**
 * Builds an extended WebP, whose canvas size sits in the `VP8X` chunk.
 *
 * @param {number} width - Width to encode.
 * @param {number} height - Height to encode.
 * @returns {Uint8Array} Header-only extended WebP payload.
 */
const createExtendedWebp = (width: number, height: number): Uint8Array => {
  const bytes: Uint8Array = new Uint8Array(32);
  const encoder: TextEncoder = new TextEncoder();
  bytes.set(encoder.encode("RIFF"), 0);
  bytes.set(encoder.encode("WEBP"), 8);
  bytes.set(encoder.encode("VP8X"), 12);
  // Two little-endian 24-bit values, each one less than the dimension.
  bytes[24] = (width - 1) & 0xff;
  bytes[25] = ((width - 1) >> 8) & 0xff;
  bytes[26] = ((width - 1) >> 16) & 0xff;
  bytes[27] = (height - 1) & 0xff;
  bytes[28] = ((height - 1) >> 8) & 0xff;
  bytes[29] = ((height - 1) >> 16) & 0xff;
  return bytes;
};

/**
 * Reads a probe result, failing the assertion when the payload was rejected.
 *
 * @param {Uint8Array} bytes - Payload to probe.
 * @returns {ProbedImage} Probed container and dimensions.
 */
const probeOrThrow = (bytes: Uint8Array): ProbedImage => {
  const probed: Option.Option<ProbedImage> = probeImage(bytes);
  if (Option.isNone(probed)) throw new Error("payload was not recognised");
  return probed.value;
};

describe("image header probing", (): void => {
  test("reads the dimensions of a PNG from its IHDR chunk", (): void => {
    const probed: ProbedImage = probeOrThrow(createPng(1024, 512));
    expect(probed).toEqual({
      format: OutputFormat.png,
      height: 512,
      width: 1024,
    });
  });

  test("walks past a JPEG segment to reach its frame header", (): void => {
    const probed: ProbedImage = probeOrThrow(createJpeg(640, 480));
    expect(probed).toEqual({
      format: OutputFormat.jpeg,
      height: 480,
      width: 640,
    });
  });

  test("reads the dimensions of a lossy WebP frame", (): void => {
    const probed: ProbedImage = probeOrThrow(createWebp(320, 240));
    expect(probed).toEqual({
      format: OutputFormat.webp,
      height: 240,
      width: 320,
    });
  });

  test("unpacks the bit field of a lossless WebP", (): void => {
    const probed: ProbedImage = probeOrThrow(createLosslessWebp(1024, 768));
    expect(probed).toEqual({
      format: OutputFormat.webp,
      height: 768,
      width: 1024,
    });
  });

  test("reads the canvas size of an extended WebP", (): void => {
    const probed: ProbedImage = probeOrThrow(createExtendedWebp(2048, 1536));
    expect(probed).toEqual({
      format: OutputFormat.webp,
      height: 1536,
      width: 2048,
    });
  });

  test("rejects a WebP whose chunk carries no dimensions", (): void => {
    const unknownChunk: Uint8Array = createExtendedWebp(64, 64);
    unknownChunk.set(new TextEncoder().encode("ANIM"), 12);
    expect(Option.isNone(probeImage(unknownChunk))).toBe(true);
  });

  test("rejects a JPEG whose segments never reach a frame header", (): void => {
    // SOI followed by one comment segment that runs to the end of the payload.
    const headerless: Uint8Array = new Uint8Array(24);
    headerless.set([0xff, 0xd8, 0xff, 0xfe], 0);
    new DataView(headerless.buffer).setUint16(4, 18);
    expect(Option.isNone(probeImage(headerless))).toBe(true);
  });

  // The declared media type is a caller-controlled header, so what decides how
  // a payload is stored and handed to an engine has to come from the bytes.
  test("rejects a payload that is not one of the accepted containers", (): void => {
    const text: Uint8Array = new TextEncoder().encode(
      "this is not an image at all, however it is announced",
    );
    expect(Option.isNone(probeImage(text))).toBe(true);
  });

  test("rejects a truncated payload of an accepted container", (): void => {
    const truncated: Uint8Array = createPng(1024, 512).slice(0, 12);
    expect(Option.isNone(probeImage(truncated))).toBe(true);
  });

  test("rejects a header declaring a zero dimension", (): void => {
    expect(Option.isNone(probeImage(createPng(0, 512)))).toBe(true);
  });
});
