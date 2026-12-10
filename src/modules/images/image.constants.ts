/** Prefix that makes an image identifier recognisable in a request body. */
const ImageIdPrefix: string = "img_";

/**
 * Media types the upload body parser reads.
 *
 * Deliberately wider than the three accepted types: a payload announced as any
 * image is read and then rejected by the platform's own uniform error body,
 * rather than by a transport-level 415 that no other route ever produces.
 */
const UploadMediaTypePattern: RegExp = /^image\//u;

/** Safe caller-facing upload messages. */
const ImageMessage = {
  empty: "image payload is empty",
  guideMode: "guides must be all or pose",
  imageBytesExceeded: "image exceeds the configured size limit",
  inputPixelsExceeded: "image exceeds the configured pixel limit",
  rawBody: "image guides require a raw image body",
  unreadable: "payload is not a readable PNG, JPEG or WebP image",
} as const;

export { ImageIdPrefix, ImageMessage, UploadMediaTypePattern };
