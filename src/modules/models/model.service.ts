import { ServiceTag } from "@app/core/runtime/service.constants";
import type { EngineCatalogShape } from "@app/infrastructure/engine/catalog/engine-catalog.interface";
import { EngineCatalog } from "@app/infrastructure/engine/catalog/engine-catalog.service";
import type { ModelServiceShape } from "@app/modules/models/model.interface";
import type { ModelView } from "@app/modules/models/model.types";
import { Effect } from "effect";

/**
 * Builds the model application service from explicit Effect dependencies.
 *
 * The catalog already merges the declared configuration with what the engines
 * report, so this is a thin pass-through that exists to keep the HTTP adapter
 * from reaching into infrastructure.
 *
 * @param {EngineCatalogShape} catalog - Capability cache.
 * @returns {ModelServiceShape} Application service implementation.
 */
const createModelService = (
  catalog: EngineCatalogShape,
): ModelServiceShape => ({
  list: (): Effect.Effect<readonly ModelView[]> => catalog.models(),
});

/** Public model catalog use case shared by every HTTP adapter. */
class ModelService extends Effect.Service<ModelService>()(
  ServiceTag.modelService,
  {
    effect: EngineCatalog.pipe(
      Effect.map(
        (catalog: EngineCatalogShape): ModelServiceShape =>
          createModelService(catalog),
      ),
    ),
  },
) {}

export { createModelService, ModelService };
