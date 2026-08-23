import { ClientIp } from "@app/core/http/client-ip.decorator";
import { HttpRoute } from "@app/core/http/http.constants";
import { HttpEffectService } from "@app/core/http/http-effect.service";
import { BearerAuthGuard } from "@app/core/security/bearer-auth.guard";
import type {
  ImageServiceError,
  ImageServiceShape,
} from "@app/modules/images/image.interface";
import { ImageService } from "@app/modules/images/image.service";
import type { InputImageResponse } from "@app/modules/images/image.types";
import {
  Body,
  Controller,
  HttpCode,
  HttpStatus,
  Post,
  UseGuards,
} from "@nestjs/common";
import { Effect } from "effect";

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
}

export { ImageController };
