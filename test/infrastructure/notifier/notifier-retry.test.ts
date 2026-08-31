import { describe, expect, test } from "bun:test";
import type { CallbacksConfig } from "@app/core/config/config.types";
import { DeliveryState } from "@app/infrastructure/notifier/notifier.constants";
import type {
  CallbackDelivery,
  DeliveryOutcome,
  DeliverySettlement,
} from "@app/infrastructure/notifier/notifier.types";
import { DeliveryOutcomeKind } from "@app/infrastructure/notifier/notifier.types";
import {
  classifyStatus,
  nextAttemptAt,
  settlementFor,
} from "@app/infrastructure/notifier/notifier-attempt.helpers";
import { TestCallback } from "@test/fixtures/platform.fixture";

/** Fixed instant so every computed deadline is derivable by hand. */
const Instant: number = 1_780_000_000_000;

/**
 * Builds a delivery that has already been attempted a given number of times.
 *
 * @param {number} attempt - Attempts already made.
 * @returns {CallbackDelivery} Delivery ready to settle.
 */
const deliveryAfter = (attempt: number): CallbackDelivery => ({
  attempt,
  eventId: "event-1",
  jobId: "job-1",
  payload: "{}",
  url: "https://receiver.test/hook",
});

/**
 * Settles one delivery against a chosen outcome.
 *
 * @param {number} attempt - Attempts already made.
 * @param {DeliveryOutcome} outcome - Outcome to settle.
 * @param {CallbacksConfig} config - Retry budget.
 * @returns {DeliverySettlement} Row that would be written.
 */
const settle = (
  attempt: number,
  outcome: DeliveryOutcome,
  config: CallbacksConfig = TestCallback,
): DeliverySettlement =>
  settlementFor(deliveryAfter(attempt), outcome, config, Instant);

/** A receiver that is temporarily unable to accept the delivery. */
const Retryable: DeliveryOutcome = {
  kind: DeliveryOutcomeKind.retryable,
  reason: "the receiver answered 503",
};

describe("delivery classification", (): void => {
  test("treats every 2xx as an acknowledgement", (): void => {
    expect(classifyStatus(200).kind).toBe(DeliveryOutcomeKind.acknowledged);
    expect(classifyStatus(202).kind).toBe(DeliveryOutcomeKind.acknowledged);
    expect(classifyStatus(299).kind).toBe(DeliveryOutcomeKind.acknowledged);
  });

  test("refuses a 4xx, because retrying will not change the answer", (): void => {
    // Spending the whole budget on a body the receiver has already understood
    // and rejected delays every delivery queued behind it.
    expect(classifyStatus(400).kind).toBe(DeliveryOutcomeKind.refused);
    expect(classifyStatus(401).kind).toBe(DeliveryOutcomeKind.refused);
    expect(classifyStatus(404).kind).toBe(DeliveryOutcomeKind.refused);
  });

  test("retries the client errors that mean 'not now' rather than 'not ever'", (): void => {
    expect(classifyStatus(408).kind).toBe(DeliveryOutcomeKind.retryable);
    expect(classifyStatus(425).kind).toBe(DeliveryOutcomeKind.retryable);
    expect(classifyStatus(429).kind).toBe(DeliveryOutcomeKind.retryable);
  });

  test("retries a 5xx, which is the receiver failing rather than refusing", (): void => {
    expect(classifyStatus(500).kind).toBe(DeliveryOutcomeKind.retryable);
    expect(classifyStatus(503).kind).toBe(DeliveryOutcomeKind.retryable);
  });

  test("carries the status in the reason, so a stuck row explains itself", (): void => {
    const outcome: DeliveryOutcome = classifyStatus(418);

    expect(
      outcome.kind === DeliveryOutcomeKind.acknowledged ? "" : outcome.reason,
    ).toContain("418");
  });
});

describe("delivery settlement", (): void => {
  test("marks an acknowledged delivery done and stops retrying it", (): void => {
    const settlement: DeliverySettlement = settle(0, {
      kind: DeliveryOutcomeKind.acknowledged,
    });

    expect(settlement.state).toBe(DeliveryState.delivered);
    expect(settlement.attempt).toBe(1);
    expect(settlement.lastError).toBeUndefined();
  });

  test("schedules another attempt while budget remains", (): void => {
    const settlement: DeliverySettlement = settle(0, Retryable);

    expect(settlement.state).toBe(DeliveryState.pending);
    expect(settlement.nextAttemptAt).toBe(
      new Date(Instant + TestCallback.retryBackoffSeconds * 1000).toISOString(),
    );
    expect(settlement.lastError).toBe(Retryable.reason);
  });

  test("backs off exponentially rather than at a fixed interval", (): void => {
    // A receiver down for a deploy is retried quickly; one down for an hour is
    // not hammered for the whole hour.
    const first: string = nextAttemptAt(1, TestCallback, Instant);
    const second: string = nextAttemptAt(2, TestCallback, Instant);
    const third: string = nextAttemptAt(3, TestCallback, Instant);

    expect(Date.parse(second) - Instant).toBe(
      2 * (Date.parse(first) - Instant),
    );
    expect(Date.parse(third) - Instant).toBe(4 * (Date.parse(first) - Instant));
  });

  test("gives up once the budget is spent, and keeps why", (): void => {
    const settlement: DeliverySettlement = settle(
      TestCallback.maxAttempts - 1,
      Retryable,
    );

    expect(settlement.state).toBe(DeliveryState.exhausted);
    expect(settlement.nextAttemptAt).toBeUndefined();
    expect(settlement.lastError).toBe(Retryable.reason);
  });

  test("gives up immediately on a refusal, whatever budget is left", (): void => {
    const settlement: DeliverySettlement = settle(0, {
      kind: DeliveryOutcomeKind.refused,
      reason: "the receiver answered 400",
    });

    expect(settlement.state).toBe(DeliveryState.exhausted);
    expect(settlement.attempt).toBe(1);
    expect(settlement.nextAttemptAt).toBeUndefined();
  });
});
