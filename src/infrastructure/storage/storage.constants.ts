/** Operator-facing storage failure messages, prefixed to the offending path. */
const StorageMessage = {
  accessFailed: "cannot access result",
  createDirectoryFailed: "cannot create result directory",
  missingFile: "result file is missing",
  publishFailed: "cannot publish result",
  removeFailed: "cannot remove result",
  streamFailed: "cannot stream result",
  writeFailed: "cannot write temporary result",
} as const;

/** Operator-facing failure messages for uploaded input images. */
const InputStorageMessage = {
  createDirectoryFailed: "cannot create input directory",
  missingFile: "input file is missing",
  publishFailed: "cannot publish input",
  readFailed: "cannot read input",
  removeFailed: "cannot remove input",
  unreadableImage: "payload is not a readable PNG, JPEG or WebP image",
  writeFailed: "cannot write temporary input",
} as const;

/** Layout of the result tree written under the configured storage root. */
const StorageLayout = {
  extensionSeparator: ".",
  inputsDirectory: "inputs",
  messageSeparator: ": ",
  pathSeparator: "/",
  resultsDirectory: "results",
  temporarySuffix: ".tmp",
} as const;

/** Leading bytes identifying each container the platform accepts. */
const ImageSignature = {
  jpeg: [0xff, 0xd8],
  png: [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a],
  riff: [0x52, 0x49, 0x46, 0x46],
  webp: [0x57, 0x45, 0x42, 0x50],
} as const;

/** WebP chunk identifiers, each carrying its dimensions somewhere else. */
const WebpChunk = {
  extended: "VP8X",
  lossless: "VP8L",
  lossy: "VP8 ",
} as const;

/**
 * Byte offsets of the dimensions inside each container header.
 *
 * Reading them directly avoids a decoding dependency for what is, in every
 * accepted format, a fixed handful of bytes near the start of the file.
 */
const ImageProbe = {
  jpegDimensionBytes: 9,
  jpegFirstSegmentOffset: 2,
  jpegFrameMarkerEnd: 0xcf,
  jpegFrameMarkerStart: 0xc0,
  jpegHeightOffset: 5,
  jpegLengthOffset: 2,
  jpegMarkerPrefix: 0xff,
  jpegWidthOffset: 7,
  pngHeaderBytes: 24,
  pngHeightOffset: 20,
  pngWidthOffset: 16,
  webpChunkLength: 4,
  webpChunkOffset: 12,
  webpDimensionMask: 0x3f_ff,
  webpExtendedHeightOffset: 27,
  webpExtendedWidthOffset: 24,
  webpFormatOffset: 8,
  webpHeaderBytes: 30,
  webpLosslessOffset: 21,
  webpLossyHeightOffset: 28,
  webpLossyWidthOffset: 26,
} as const;

/** Markers that carry a frame header but are not start-of-frame segments. */
const JpegNonFrameMarker: readonly number[] = [0xc4, 0xc8, 0xcc];

export {
  ImageProbe,
  ImageSignature,
  InputStorageMessage,
  JpegNonFrameMarker,
  StorageLayout,
  StorageMessage,
  WebpChunk,
};
