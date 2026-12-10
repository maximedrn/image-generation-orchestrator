import { InvalidRequestError } from "@app/core/errors/error.types";
import { ClientIp } from "@app/core/http/client-ip.decorator";
import {
  HttpRoute,
  HttpSegment,
  ImageGuideTimeout,
} from "@app/core/http/http.constants";
import { HttpEffectService } from "@app/core/http/http-effect.service";
import { SchemaValidationPipe } from "@app/core/http/schema-validation.pipe";
import { BearerAuthGuard } from "@app/core/security/bearer-auth.guard";
import { ImageMessage } from "@app/modules/images/image.constants";
import type {
  ImageServiceError,
  ImageServiceShape,
} from "@app/modules/images/image.interface";
import { ImageService } from "@app/modules/images/image.service";
import type { InputImageResponse } from "@app/modules/images/image.types";
import {
  type GuideQuery,
  GuideQuerySchema,
  type ImageGuides,
} from "@app/modules/images/image-guide.schema";
import {
  type ImageGuideError,
  ImageGuideService,
} from "@app/modules/images/image-guide.service";
import {
  Body,
  Controller,
  HttpCode,
  HttpStatus,
  Post,
  Query,
  Req,
  UseGuards,
} from "@nestjs/common";
import { Effect } from "effect";
import type { FastifyRequest } from "fastify";

/** Protected upload HTTP adapter for generation input images. */
@Controller(HttpRoute.imageCollection)
@UseGuards(BearerAuthGuard)
class ImageController {
  readonly #httpEffect: HttpEffectService;

  /**
   * Creates the image HTTP adapter.
   *
   * @param {HttpEffectService} httpEffect - Typed Effect/HTTP bridge.
   */
  constructor(httpEffect: HttpEffectService) {
    this.#httpEffect = httpEffect;
  }

  /**
   * Stores one uploaded image and returns the identifier a job references.
   *
   * The body arrives as raw bytes rather than JSON, so there is no schema to
   * validate at the boundary: the container is read from the payload itself.
   *
   * @param {Buffer} body - Raw image payload read by the Fastify parser.
   * @param {string} clientIp - Caller address used only for rate limiting.
   * @returns {Promise<InputImageResponse>} Stored image.
   */
  @Post()
  @HttpCode(HttpStatus.CREATED)
  upload(
    @Body() body: Buffer,
    @ClientIp() clientIp: string,
  ): Promise<InputImageResponse> {
    return this.#httpEffect.run(
      Effect.flatMap(
        ImageService,
        (
          service: ImageServiceShape,
        ): Effect.Effect<InputImageResponse, ImageServiceError> =>
          service.upload(new Uint8Array(body), clientIp),
      ),
    );
  }

  /**
   * Forwards an authenticated photo for private guide annotation.
   *
   * @param {unknown} body - Buffered image payload.
   * @param {GuideQuery} query - Requested guide set.
   * @param {string} clientIp - Caller address used only for rate limiting.
   * @param {FastifyRequest} request - Request carrying the response socket.
   * @return {Promise<ImageGuides>} Selected guides.
   */
  @Post(HttpSegment.guides)
  @HttpCode(HttpStatus.OK)
  guides(
    @Body() body: unknown,
    @Query(new SchemaValidationPipe(GuideQuerySchema, ImageMessage.guideMode))
    query: GuideQuery,
    @ClientIp() clientIp: string,
    @Req() request: FastifyRequest,
  ): Promise<ImageGuides> {
    // The body is already read. Keep the connection open through inference.
    request.raw.socket.setTimeout?.(ImageGuideTimeout.socketMs);
    return this.#httpEffect.run(
      Buffer.isBuffer(body)
        ? Effect.flatMap(
            ImageGuideService,
            (
              service: ImageGuideService,
            ): Effect.Effect<ImageGuides, ImageGuideError> =>
              service.annotate(body, query.guides, clientIp),
          )
        : Effect.fail(
            new InvalidRequestError({ message: ImageMessage.rawBody }),
          ),
    );
  }
}

export { ImageController };
