import { HttpRoute } from "@app/core/http/http.constants";
import { HttpEffectService } from "@app/core/http/http-effect.service";
import { BearerAuthGuard } from "@app/core/security/bearer-auth.guard";
import type { ModelServiceShape } from "@app/modules/models/model.interface";
import { ModelService } from "@app/modules/models/model.service";
import type { ModelView } from "@app/modules/models/model.types";
import { Controller, Get, UseGuards } from "@nestjs/common";
import { Effect } from "effect";

/** Protected model-catalog HTTP adapter. */
@Controller(HttpRoute.modelCollection)
@UseGuards(BearerAuthGuard)
class ModelController {
  readonly #httpEffect: HttpEffectService;

  /**
   * Creates the model HTTP adapter.
   *
   * @param {HttpEffectService} httpEffect - Typed Effect/HTTP bridge.
   */
  constructor(httpEffect: HttpEffectService) {
    this.#httpEffect = httpEffect;
  }

  /**
   * Lists every model alias with the bounds and selections it offers.
   *
   * @returns {Promise<readonly ModelView[]>} Model catalog.
   */
  @Get()
  list(): Promise<readonly ModelView[]> {
    return this.#httpEffect.run(
      Effect.flatMap(
        ModelService,
        (service: ModelServiceShape): Effect.Effect<readonly ModelView[]> =>
          service.list(),
      ),
    );
  }
}

export { ModelController };
