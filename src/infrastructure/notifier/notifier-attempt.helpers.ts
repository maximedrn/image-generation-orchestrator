import type { CallbacksConfig } from "@app/core/config/config.types";
import {
  AcknowledgedStatus,
  BackoffBase,
  DeliveryError,
  DeliveryRequest,
  DeliveryState,
  MillisecondsPerSecond,
  PermanentStatus,
  RedirectPolicy,
  RedirectStatus,
  RetryableClientStatus,
} from "@app/infrastructure/notifier/notifier.constants";
import type {
  CallbackDelivery,
  DeliveryOutcome,
  DeliverySettlement,
} from "@app/infrastructure/notifier/notifier.types";
import { DeliveryOutcomeKind } from "@app/infrastructure/notifier/notifier.types";
import { deliveryHeaders } from "@app/infrastructure/notifier/notifier-signing.helpers";
import { isDeliverable } from "@app/infrastructure/notifier/notifier-target.helpers";
import {
  FetchHttpClient,
  HttpBody,
  type HttpClient,
  HttpClientRequest,
  type HttpClientResponse,
} from "@effect/platform";
import { DateTime, Duration, Effect } from "effect";

/**
 * Classifies the status a receiver answered with.
 *
 * The three-way split is the whole point. A 2xx is done. A 4xx that is not one
 * of the retryable ones is the receiver saying it understood and refused, and
 * retrying that spends the entire budget on an answer that will not change --
 * delaying every delivery queued behind it. Everything else is the receiver
 * being temporarily unable, which is exactly what retries are for.
 *
 * @param {number} status - Status the receiver answered with.
 * @returns {DeliveryOutcome} How the sender should treat it.
 */
const classifyStatus = (status: number): DeliveryOutcome => {
  if (
    status >= AcknowledgedStatus.minimum &&
    status < AcknowledgedStatus.maximum
  ) {
    return { kind: DeliveryOutcomeKind.acknowledged };
  }
  const reason: string = `${DeliveryError.status} ${status}`;
  // A 3xx counts as a refusal. Redirects are not followed, so one is either a
  // misconfigured receiver or an attempt to walk the platform to an address
  // the target check refused -- and neither improves on a retry.
  const permanent: boolean =
    (status >= RedirectStatus.minimum && status < RedirectStatus.maximum) ||
    (status >= PermanentStatus.clientMinimum &&
      status < PermanentStatus.clientMaximum &&
      !RetryableClientStatus.includes(status));
  return permanent
    ? { kind: DeliveryOutcomeKind.refused, reason }
    : { kind: DeliveryOutcomeKind.retryable, reason };
};

/**
 * Posts one delivery and reports what came back.
 *
 * The stored payload is sent verbatim. It is the string that was signed, and
 * re-serializing a parsed copy of it would change key order or whitespace and
 * leave the receiver computing a different HMAC over different bytes.
 *
 * A transport failure is retryable rather than refused: a receiver that cannot
 * be reached has not said anything about the request.
 *
 * @param {HttpClient.HttpClient} client - Effect HTTP client.
 * @param {CallbacksConfig} config - Signing and timeout settings.
 * @param {CallbackDelivery} delivery - What is owed.
 * @returns {Effect.Effect<DeliveryOutcome>} Outcome of this attempt.
 */
const attemptDelivery = (
  client: HttpClient.HttpClient,
  config: CallbacksConfig,
  delivery: CallbackDelivery,
): Effect.Effect<DeliveryOutcome> =>
  isDeliverable(delivery.url, config).pipe(
    Effect.flatMap(
      (allowed: boolean): Effect.Effect<DeliveryOutcome> =>
        allowed
          ? sendDelivery(client, config, delivery)
          : Effect.succeed({
              kind: DeliveryOutcomeKind.refused,
              reason: DeliveryError.target,
            }),
    ),
  );

/**
 * Posts one delivery to a target that has just been checked.
 *
 * Redirects are not followed. A receiver that answers 302 is either
 * misconfigured or walking the platform to an address the target check just
 * refused, and following one would make that check decorative. The 3xx is
 * reported as a refusal rather than retried, because it will not change.
 *
 * @param {HttpClient.HttpClient} client - Effect HTTP client.
 * @param {CallbacksConfig} config - Signing and timeout settings.
 * @param {CallbackDelivery} delivery - What is owed.
 * @returns {Effect.Effect<DeliveryOutcome>} Outcome of this attempt.
 */
const sendDelivery = (
  client: HttpClient.HttpClient,
  config: CallbacksConfig,
  delivery: CallbackDelivery,
): Effect.Effect<DeliveryOutcome> =>
  DateTime.now.pipe(
    Effect.flatMap(
      (now: DateTime.Utc): Effect.Effect<DeliveryOutcome> =>
        client
          .execute(
            HttpClientRequest.setHeaders(
              HttpClientRequest.setBody(
                HttpClientRequest.make(DeliveryRequest.method)(delivery.url),
                HttpBody.text(delivery.payload, DeliveryRequest.contentType),
              ),
              deliveryHeaders(
                config.secret,
                config.keyId,
                delivery.payload,
                DateTime.toEpochMillis(now),
              ),
            ),
          )
          .pipe(
            Effect.timeout(Duration.seconds(config.timeoutSeconds)),
            Effect.map(
              (
                response: HttpClientResponse.HttpClientResponse,
              ): DeliveryOutcome => classifyStatus(response.status),
            ),
            Effect.catchAll(
              (cause: unknown): Effect.Effect<DeliveryOutcome> =>
                Effect.succeed({
                  kind: DeliveryOutcomeKind.retryable,
                  reason: `${DeliveryError.network}: ${String(cause)}`,
                }),
            ),
            Effect.scoped,
            Effect.provideService(FetchHttpClient.RequestInit, {
              redirect: RedirectPolicy.manual,
            }),
          ),
    ),
  );

/**
 * Computes when a failed attempt should next be tried.
 *
 * Exponential rather than fixed, so a receiver that is down for a deploy is
 * retried quickly and one that is down for an hour is not hammered for the
 * whole hour.
 *
 * @param {number} attempt - Attempts already made, including this one.
 * @param {CallbacksConfig} config - Backoff settings.
 * @param {number} nowMilliseconds - Current time.
 * @returns {string} ISO timestamp of the next attempt.
 */
const nextAttemptAt = (
  attempt: number,
  config: CallbacksConfig,
  nowMilliseconds: number,
): string =>
  new Date(
    nowMilliseconds +
      config.retryBackoffSeconds *
        BackoffBase ** (attempt - 1) *
        MillisecondsPerSecond,
  ).toISOString();

/**
 * Turns an attempt's outcome into the row the sender writes back.
 *
 * A refusal and an exhausted budget both end as `exhausted`, and both keep
 * their reason. The row is not deleted: an operator asking why a caller was
 * never told needs it to answer.
 *
 * @param {CallbackDelivery} delivery - What was attempted.
 * @param {DeliveryOutcome} outcome - How it went.
 * @param {CallbacksConfig} config - Retry budget and backoff.
 * @param {number} nowMilliseconds - Current time.
 * @returns {DeliverySettlement} Row to persist.
 */
const settlementFor = (
  delivery: CallbackDelivery,
  outcome: DeliveryOutcome,
  config: CallbacksConfig,
  nowMilliseconds: number,
): DeliverySettlement => {
  const attempt: number = delivery.attempt + 1;
  if (outcome.kind === DeliveryOutcomeKind.acknowledged) {
    return {
      attempt,
      eventId: delivery.eventId,
      state: DeliveryState.delivered,
    };
  }
  const spent: boolean =
    outcome.kind === DeliveryOutcomeKind.refused ||
    attempt >= config.maxAttempts;
  return {
    attempt,
    eventId: delivery.eventId,
    lastError: outcome.reason,
    ...(spent
      ? {}
      : { nextAttemptAt: nextAttemptAt(attempt, config, nowMilliseconds) }),
    state: spent ? DeliveryState.exhausted : DeliveryState.pending,
  };
};

export {
  attemptDelivery,
  classifyStatus,
  nextAttemptAt,
  sendDelivery,
  settlementFor,
};
