import { ModelController } from "@app/modules/models/model.controller";
import { Module } from "@nestjs/common";

/** Read-only catalog of what every configured model alias can generate. */
@Module({ controllers: [ModelController] })
class ModelsModule {}

export { ModelsModule };
