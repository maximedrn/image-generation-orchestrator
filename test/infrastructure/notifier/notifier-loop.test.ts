import { expect, test } from "bun:test";
import { DatabaseError } from "@app/core/errors/error.types";
import type {
  CallbackRepositoryShape,
  NotifierShape,
} from "@app/infrastructure/notifier/notifier.interface";
import { createNotifier } from "@app/infrastructure/notifier/notifier.service";
import type { CallbackDelivery } from "@app/infrastructure/notifier/notifier.types";
import { HttpClient } from "@effect/platform";
import { TestCallback } from "@test/fixtures/platform.fixture";
import { TestFailureMessage } from "@test/fixtures/test.constants";
import { Duration, Effect, Option } from "effect";

/** Claim counts and unexpected delivery reason for the retry scenario. */
const RetryScenario = {
  firstClaim: 1,
  initialClaims: 0,
  retriedClaims: 2,
  unexpectedDelivery: "the empty outbox attempted a delivery",
} as const;

test("the running callback sender retries a failed database claim", async (): Promise<void> => {
  const recovered: PromiseWithResolvers<number> =
    Promise.withResolvers<number>();
  let claims: number = RetryScenario.initialClaims;
  const repository: CallbackRepositoryShape = {
    /**
     * Simulates an unavailable database on the first attempt.
     * @return {Effect.Effect<readonly CallbackDelivery[], DatabaseError>} Rows.
     */
    claimDue: (): Effect.Effect<readonly CallbackDelivery[], DatabaseError> => {
      claims += RetryScenario.firstClaim;
      return claims === RetryScenario.firstClaim
        ? Effect.fail(
            new DatabaseError({ message: TestFailureMessage.databaseGone }),
          )
        : Effect.succeed([]);
    },
    /**
     * Signals after the sender finishes its first successful claim pass.
     * @return {Effect.Effect<Option.Option<string>>} Empty outbox deadline.
     */
    nextDue: (): Effect.Effect<Option.Option<string>> =>
      Effect.sync((): Option.Option<string> => {
        recovered.resolve(claims);
        return Option.none();
      }),
    /**
     * Fails if the sender tries to settle a delivery from an empty outbox.
     * @return {Effect.Effect<never>} Unexpected settlement defect.
     */
    settle: (): Effect.Effect<never> =>
      Effect.die(RetryScenario.unexpectedDelivery),
  };
  const worker: NotifierShape = createNotifier({
    client: HttpClient.make(
      (): Effect.Effect<never> => Effect.die(RetryScenario.unexpectedDelivery),
    ),
    config: TestCallback,
    repository,
  });
  const attempts: number = await Effect.runPromise(
    Effect.scoped(
      Effect.forkScoped(worker.run).pipe(
        Effect.zipRight(
          Effect.promise((): Promise<number> => recovered.promise),
        ),
        Effect.timeout(Duration.seconds(TestCallback.timeoutSeconds)),
      ),
    ),
  );
  expect(attempts).toBe(RetryScenario.retriedClaims);
});
