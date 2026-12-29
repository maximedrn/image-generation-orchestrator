import { ServiceTag } from "@app/core/runtime/service.constants";
import { DatabaseService } from "@app/infrastructure/database/database.service";
import type {
  DatabaseServiceShape,
  PlatformDatabase,
} from "@app/infrastructure/database/database.types";
import {
  createInput,
  deleteInputs,
  getInputById,
  linkJobInputs,
  listExpiredInputs,
  listJobInputs,
} from "@app/infrastructure/database/repository/inputs/input-repository.helpers";
import type { InputRepositoryShape } from "@app/modules/images/image.interface";
import { Effect } from "effect";

/**
 * Builds the Drizzle implementation of the input registry port.
 *
 * @param {PlatformDatabase} database - Typed Drizzle database.
 * @returns {InputRepositoryShape} Fully effectful repository implementation.
 */
const createInputRepository = (
  database: PlatformDatabase,
): InputRepositoryShape => ({
  create: createInput.bind(undefined, database),
  deleteMany: deleteInputs.bind(undefined, database),
  getById: getInputById.bind(undefined, database),
  linkJob: linkJobInputs.bind(undefined, database),
  listExpired: listExpiredInputs.bind(undefined, database),
  listForJob: listJobInputs.bind(undefined, database),
});

/** Durable registry of the images callers upload as generation input. */
class InputRepository extends Effect.Service<InputRepository>()(
  ServiceTag.inputRepository,
  {
    effect: DatabaseService.pipe(
      Effect.map(
        (service: DatabaseServiceShape): InputRepositoryShape =>
          createInputRepository(service.database),
      ),
    ),
  },
) {}

export { createInputRepository, InputRepository };
