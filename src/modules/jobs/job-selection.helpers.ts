import {
  EngineUnavailableError,
  InvalidRequestError,
} from "@app/core/errors/error.types";
import { JobMessage } from "@app/modules/jobs/job.constants";
import type {
  JobControlNetSelection,
  JobCreateRequest,
  JobLoraSelection,
} from "@app/modules/jobs/job.types";
import type { ModelLora, ModelView } from "@app/modules/models/model.types";
import { Effect, Array as EffectArray, Option, Predicate } from "effect";

/** One named selection checked against what the model publishes. */
interface NamedSelection {
  readonly available: readonly string[];
  readonly message: string;
  readonly requested: readonly string[];
  readonly requirePublished?: boolean;
}

/** A requested selection had no catalog or was absent from it. */
type SelectionError = EngineUnavailableError | InvalidRequestError;

/**
 * Wraps an optional name so every selection is a list of the same shape.
 *
 * @param {string | undefined} name - Name the caller may have selected.
 * @returns {readonly string[]} Singleton, or nothing.
 */
const selectedName = (name: string | undefined): readonly string[] =>
  Option.match(Option.fromNullable(name), {
    onNone: (): readonly string[] => [],
    onSome: (present: string): readonly string[] => [present],
  });

/**
 * Lists every name a request selects from the model catalog.
 *
 * @param {JobCreateRequest} request - Schema-valid request.
 * @param {ModelView} model - Current catalog entry of the target model.
 * @returns {readonly NamedSelection[]} Selections and the lists they must be in.
 */
const namedSelections = (
  request: JobCreateRequest,
  model: ModelView,
): readonly NamedSelection[] => [
  {
    available: model.controlNetModels,
    message: JobMessage.unknownControlNet,
    requested: (request.controlNets ?? []).map(
      (guide: JobControlNetSelection): string => guide.model,
    ),
    requirePublished: true,
  },
  {
    available: model.loras.map((lora: ModelLora): string => lora.name),
    message: JobMessage.unknownLora,
    requested: (request.loras ?? []).map(
      (lora: JobLoraSelection): string => lora.name,
    ),
  },
  {
    available: model.samplers,
    message: JobMessage.unknownSampler,
    requested: selectedName(request.sampler),
  },
  {
    available: model.schedulers,
    message: JobMessage.unknownScheduler,
    requested: selectedName(request.scheduler),
  },
  {
    available: model.upscalers,
    message: JobMessage.unknownUpscaler,
    requested: selectedName(request.hires?.upscaler),
  },
];

/**
 * Reports the requested names a model does not publish.
 *
 * An empty list defers to the engine for legacy selectors. Named ControlNets
 * always require an advertised registry entry.
 *
 * @param {NamedSelection} selection - Requested names and the published list.
 * @return {readonly string[]} Names that cannot be honoured.
 */
const unknownNames = (selection: NamedSelection): readonly string[] =>
  EffectArray.isNonEmptyReadonlyArray(selection.available) ||
  selection.requirePublished
    ? selection.requested.filter(
        (name: string): boolean => !selection.available.includes(name),
      )
    : [];

/**
 * Validates every name a request selects against the model catalog.
 *
 * While no engine serving the model has answered a capability probe there is
 * nothing to validate against, so a request naming anything selectable is
 * answered with the same unavailability the platform reports when no engine
 * serves the model at all, and can simply be retried.
 *
 * @param {JobCreateRequest} request - Schema-valid request.
 * @param {ModelView} model - Current catalog entry of the target model.
 * @returns {Effect.Effect<void, EngineUnavailableError | InvalidRequestError>} Validation effect.
 */
const validateSelections = (
  request: JobCreateRequest,
  model: ModelView,
): Effect.Effect<void, EngineUnavailableError | InvalidRequestError> => {
  const selections: readonly NamedSelection[] = namedSelections(request, model);
  const selectsAnything: boolean = selections.some(
    (selection: NamedSelection): boolean => selection.requested.length > 0,
  );
  if (selectsAnything && !model.available) {
    return Effect.fail(
      new EngineUnavailableError({
        message: `${JobMessage.capabilitiesUnknown}: ${model.id}`,
      }),
    );
  }
  const rejected: readonly string[] = selections.flatMap(
    (selection: NamedSelection): readonly string[] =>
      unknownNames(selection).map(
        (name: string): string => `${selection.message}: ${name}`,
      ),
  );
  return rejected.length === 0
    ? Effect.void
    : Effect.fail(new InvalidRequestError({ message: rejected.join("; ") }));
};

/**
 * Finds the requested model and validates its selectable names.
 *
 * @param {JobCreateRequest} request - Schema-valid request.
 * @param {readonly ModelView[]} models - Current public catalog.
 * @return {Effect.Effect<void, SelectionError>} Validation result.
 */
const validateCatalogSelections = (
  request: JobCreateRequest,
  models: readonly ModelView[],
): Effect.Effect<void, SelectionError> => {
  const model: ModelView | undefined = models.find(
    (candidate: ModelView): boolean => candidate.id === request.model,
  );
  if (Predicate.isNotUndefined(model))
    return validateSelections(request, model);
  return Predicate.isUndefined(request.controlNets)
    ? Effect.void
    : Effect.fail(
        new EngineUnavailableError({
          message: JobMessage.capabilitiesUnknown,
        }),
      );
};

export type { NamedSelection };
export {
  namedSelections,
  selectedName,
  unknownNames,
  validateCatalogSelections,
  validateSelections,
};
