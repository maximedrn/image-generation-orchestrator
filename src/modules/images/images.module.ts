import { ImageController } from "@app/modules/images/image.controller";
import { Module } from "@nestjs/common";

/** Upload endpoint for the images a generation is conditioned on. */
@Module({ controllers: [ImageController] })
class ImagesModule {}

export { ImagesModule };
