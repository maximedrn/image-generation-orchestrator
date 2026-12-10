import type { ModelFeatureValue } from "@app/core/config/config.types";
import type { OutputFormatValue } from "@app/modules/jobs/job.types";

/** One LoRA a model offers, named as a request must select it. */
interface ModelLora {
  readonly name: string;
}

/**
 * Everything a client needs to compose a request against one model alias.
 *
 * `features` and the dimension bounds come from the deployment, so they are
 * always answered. The selectable lists come from the engine, so they are empty
 * until one has answered a capability probe, which `available` reports.
 */
interface ModelView {
  readonly available: boolean;
  readonly controlNetModels: readonly string[];
  readonly features: readonly ModelFeatureValue[];
  readonly id: string;
  readonly loras: readonly ModelLora[];
  readonly maxHeight: number;
  readonly maxWidth: number;
  readonly outputFormats: readonly OutputFormatValue[];
  readonly samplers: readonly string[];
  readonly schedulers: readonly string[];
  readonly upscalers: readonly string[];
}

export type { ModelLora, ModelView };
