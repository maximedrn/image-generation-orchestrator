import type { ModelView } from "@app/modules/models/model.types";
import type { Effect } from "effect";

/** Application port consumed by the NestJS catalog adapter. */
interface ModelServiceShape {
  /** Lists every configured model alias with what it currently offers. */
  readonly list: () => Effect.Effect<readonly ModelView[]>;
}

export type { ModelServiceShape };
