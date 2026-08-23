import type { PlatformConfig } from "@app/core/config/config.types";
import { UploadMediaTypePattern } from "@app/modules/images/image.constants";
import type { FastifyAdapter } from "@nestjs/platform-fastify";

/**
 * Teaches Fastify to read an image upload as raw bytes.
 *
 * Buffered rather than streamed, unlike a generated result: an upload is
 * bounded by `limits.maxImageBytes`, that bound is enforced by the parser
 * itself, and the platform has to hold the whole payload anyway to read its
 * header and hash it.
 *
 * @param {FastifyAdapter} adapter - Fastify HTTP adapter being configured.
 * @param {PlatformConfig} config - Fully validated startup configuration.
 * @returns {void} The adapter is configured in place.
 */
const registerImageParser = (
  adapter: FastifyAdapter,
  config: PlatformConfig,
): void => {
  adapter.getInstance().addContentTypeParser<Buffer>(
    UploadMediaTypePattern,
    { bodyLimit: config.limits.maxImageBytes, parseAs: "buffer" },
    // Parameters are typed by Fastify's own parser signature: annotating them
    // here would pin the request type to one of the two Fastify copies the
    // isolated linker installs, which are structurally incompatible.
    (_request, body, done): void => {
      done(null, body);
    },
  );
};

export { registerImageParser };
