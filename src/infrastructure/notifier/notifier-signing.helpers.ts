import {
  DeliveryRequest,
  DeliverySignature,
  MillisecondsPerSecond,
} from "@app/infrastructure/notifier/notifier.constants";

/**
 * Builds the material a delivery signature covers.
 *
 * The timestamp is part of it, not merely a header sent alongside. A signature
 * over the body alone proves the body was not altered but says nothing about
 * when it was sent, so a captured delivery could be replayed forever under a
 * fresh header. Signing the pair is what lets the receiver bound the age.
 *
 * @param {string} timestamp - Unix seconds, as sent.
 * @param {string} body - Exact serialized body.
 * @returns {string} Signed material.
 */
const signedMaterial = (timestamp: string, body: string): string =>
  `${timestamp}${DeliverySignature.timestampSeparator}${body}`;

/**
 * Computes the hex HMAC of some material under a secret.
 *
 * @param {string} secret - Shared signing secret.
 * @param {string} material - What the signature covers.
 * @returns {string} Hex digest.
 */
const sign = (secret: string, material: string): string =>
  new Bun.CryptoHasher(DeliverySignature.algorithm, secret)
    .update(material)
    .digest(DeliverySignature.encoding);

/**
 * Builds every header one delivery attempt carries.
 *
 * The key identifier travels with the signature so the secret can be rotated
 * without a flag day: a receiver that knows both keys accepts deliveries signed
 * with either, which is what lets the two sides cut over at different times.
 *
 * @param {string} secret - Shared signing secret.
 * @param {string} keyId - Identifier of the key in use.
 * @param {string} body - Exact serialized body.
 * @param {number} nowMilliseconds - Current time.
 * @returns {Record<string, string>} Request headers.
 */
const deliveryHeaders = (
  secret: string,
  keyId: string,
  body: string,
  nowMilliseconds: number,
): Record<string, string> => {
  const timestamp: string = String(
    Math.floor(nowMilliseconds / MillisecondsPerSecond),
  );
  return {
    [DeliveryRequest.contentTypeHeader]: DeliveryRequest.contentType,
    [DeliverySignature.keyHeader]: keyId,
    [DeliverySignature.signatureHeader]: `${DeliverySignature.prefix}${sign(
      secret,
      signedMaterial(timestamp, body),
    )}`,
    [DeliverySignature.timestampHeader]: timestamp,
  };
};

export { deliveryHeaders, sign, signedMaterial };
