import { describe, expect, test } from "bun:test";
import {
  DeliveryRequest,
  DeliverySignature,
  MillisecondsPerSecond,
} from "@app/infrastructure/notifier/notifier.constants";
import {
  deliveryHeaders,
  sign,
  signedMaterial,
} from "@app/infrastructure/notifier/notifier-signing.helpers";
import { TestCallback } from "@test/fixtures/platform.fixture";

/** A body with the punctuation a naive concatenation would mangle. */
const Body: string = '{"eventId":"e-1","jobId":"job.1","type":"succeeded"}';

/** Fixed instant so the timestamp in every expectation is derivable. */
const Instant: number = 1_780_000_000_000;

/**
 * Verifies a delivery the way the receiver does, from first principles.
 *
 * Written out here rather than by calling the sender's own helpers: a test that
 * signs with the code under test and compares the result to itself passes even
 * when the scheme is wrong. This is the receiver's rule, stated independently.
 *
 * @param {Record<string, string>} headers - Headers the sender produced.
 * @param {string} body - Body the sender sent.
 * @param {string} secret - Shared secret.
 * @returns {boolean} Whether the delivery verifies.
 */
const verifiesIndependently = (
  headers: Record<string, string>,
  body: string,
  secret: string,
): boolean => {
  const expected: string = `${DeliverySignature.prefix}${new Bun.CryptoHasher(
    "sha256",
    secret,
  )
    .update(`${headers[DeliverySignature.timestampHeader]}.${body}`)
    .digest("hex")}`;
  return headers[DeliverySignature.signatureHeader] === expected;
};

describe("delivery signing", (): void => {
  test("produces a signature the receiver's own rule accepts", (): void => {
    const headers: Record<string, string> = deliveryHeaders(
      TestCallback.secret,
      TestCallback.keyId,
      Body,
      Instant,
    );

    expect(verifiesIndependently(headers, Body, TestCallback.secret)).toBe(
      true,
    );
  });

  test("does not verify under a different secret", (): void => {
    const headers: Record<string, string> = deliveryHeaders(
      TestCallback.secret,
      TestCallback.keyId,
      Body,
      Instant,
    );

    expect(verifiesIndependently(headers, Body, "someone-elses-secret")).toBe(
      false,
    );
  });

  test("covers the body, so a tampered one stops verifying", (): void => {
    const headers: Record<string, string> = deliveryHeaders(
      TestCallback.secret,
      TestCallback.keyId,
      Body,
      Instant,
    );

    expect(
      verifiesIndependently(
        headers,
        Body.replace("succeeded", "failed"),
        TestCallback.secret,
      ),
    ).toBe(false);
  });

  test("covers the timestamp, so a replay cannot present a fresh one", (): void => {
    // This is the property that makes the age check meaningful. If the
    // timestamp were merely sent alongside, anyone holding a captured delivery
    // could keep it valid forever by rewriting the header.
    const headers: Record<string, string> = deliveryHeaders(
      TestCallback.secret,
      TestCallback.keyId,
      Body,
      Instant,
    );
    const replayed: Record<string, string> = {
      ...headers,
      [DeliverySignature.timestampHeader]: String(
        Math.floor(Instant / MillisecondsPerSecond) + 600,
      ),
    };

    expect(verifiesIndependently(replayed, Body, TestCallback.secret)).toBe(
      false,
    );
  });

  test("names the key it signed with, so the secret can be rotated", (): void => {
    const headers: Record<string, string> = deliveryHeaders(
      TestCallback.secret,
      TestCallback.keyId,
      Body,
      Instant,
    );

    expect(headers[DeliverySignature.keyHeader]).toBe(TestCallback.keyId);
    expect(headers[DeliveryRequest.contentTypeHeader]).toBe(
      DeliveryRequest.contentType,
    );
  });

  test("sends the timestamp in seconds, which is the unit the receiver reads", (): void => {
    const headers: Record<string, string> = deliveryHeaders(
      TestCallback.secret,
      TestCallback.keyId,
      Body,
      Instant,
    );

    expect(headers[DeliverySignature.timestampHeader]).toBe(
      String(Instant / MillisecondsPerSecond),
    );
  });

  test("separates timestamp from body, so the pair cannot be re-split", (): void => {
    // Without a separator, ("17", "80x") and ("1780", "x") would produce the
    // same material and therefore the same signature.
    expect(signedMaterial("17", "80x")).not.toBe(signedMaterial("1780", "x"));
    expect(sign(TestCallback.secret, signedMaterial("17", "80x"))).not.toBe(
      sign(TestCallback.secret, signedMaterial("1780", "x")),
    );
  });
});
