/**
 * How a terminal outcome is delivered, and what the receiver checks.
 *
 * The scheme is not ours to choose freely: the receiver already verifies
 * deliveries this way, and a signature computed over different material is
 * indistinguishable from a forgery. Everything here is the contract.
 */

/** Lifecycle of one owed callback. */
const DeliveryState = {
  // Acknowledged with a 2xx. Terminal, and never retried.
  delivered: "delivered",
  // Out of attempts, or refused in a way that retrying cannot fix. Terminal,
  // and kept rather than deleted: an operator asking why a caller was never
  // told needs the row and its last error to answer.
  exhausted: "exhausted",
  // Owed and not yet acknowledged. The only state the sender claims from.
  pending: "pending",
} as const;

/** Delivery lifecycle literal union. */
type DeliveryStateValue = (typeof DeliveryState)[keyof typeof DeliveryState];

/**
 * Signing scheme, matching what the receiver verifies byte for byte.
 *
 * The timestamp is inside the signed material rather than merely sent
 * alongside it. A signature over the body alone proves the body was not
 * altered but says nothing about when it was sent, so a captured delivery
 * could be replayed forever under a fresh header.
 */
const DeliverySignature = {
  algorithm: "sha256",
  encoding: "hex",
  keyHeader: "x-signature-key",
  prefix: "sha256=",
  signatureHeader: "x-signature",
  timestampHeader: "x-timestamp",
  timestampSeparator: ".",
} as const;

/** Fields of the signed body. */
const DeliveryField = {
  error: "error",
  eventId: "eventId",
  jobId: "jobId",
  occurredAt: "occurredAt",
  resultUrls: "resultUrls",
  type: "type",
} as const;

/** Request shape of one delivery attempt. */
const DeliveryRequest = {
  contentType: "application/json",
  contentTypeHeader: "content-type",
  method: "POST",
} as const;

/**
 * How many owed callbacks one pass takes.
 *
 * Bounded because the sender attempts a claimed batch concurrently. After a
 * receiver has been down long enough for a few hundred retries to come due at
 * once, an unbounded claim would open a few hundred sockets in one tick and
 * spend the request timeout on all of them together. The rest stay claimable
 * and the next pass takes them.
 */
const DeliveryBatch: number = 32;

/** Milliseconds in one second, spelled once. */
const MillisecondsPerSecond = 1000;

/**
 * Smallest HTTP status the sender treats as an acknowledgement.
 *
 * Anything below is not a 2xx and anything at or above is not either, so the
 * pair brackets exactly the successful range.
 */
const AcknowledgedStatus = {
  maximum: 300,
  minimum: 200,
} as const;

/**
 * Statuses that will never succeed however many times they are retried.
 *
 * A 4xx that is not one of the retryable ones means the receiver understood
 * the request and refused it. Retrying is then a way to spend the whole budget
 * on an answer that will not change, which delays every other delivery behind
 * it.
 */
const PermanentStatus = {
  clientMaximum: 500,
  clientMinimum: 400,
} as const;

/**
 * Client errors that are still worth retrying.
 *
 * 408 and 429 are the receiver saying "not now" rather than "not ever", and a
 * 425 is it saying the request arrived too early to be processed.
 */
const RetryableClientStatus: readonly number[] = [408, 425, 429];

/** Exponent base of the retry backoff. */
const BackoffBase = 2;

/** Operator-facing notifier messages. */
const NotifierMessage = {
  attemptFailed: "callback delivery attempt failed",
  exhausted: "callback delivery gave up",
  iterationFailed: "callback sender iteration failed",
  refused: "callback delivery refused permanently",
  unsigned: "callback owed but no signing secret is configured",
} as const;

/** Reasons a delivery attempt did not succeed, recorded on the row. */
const DeliveryError = {
  network: "the receiver could not be reached",
  status: "the receiver answered",
  target:
    "the callback address is not one the platform will deliver to: it must " +
    "resolve only to public hosts",
} as const;

/**
 * Redirect statuses, which this sender refuses rather than follows.
 *
 * Following one would let a receiver that passed the address check hand the
 * platform a second address that never did.
 */
const RedirectStatus = {
  maximum: 400,
  minimum: 300,
} as const;

/** How `fetch` is told not to follow a redirect. */
const RedirectPolicy = {
  manual: "manual",
} as const;

export type { DeliveryStateValue };
export {
  AcknowledgedStatus,
  BackoffBase,
  DeliveryBatch,
  DeliveryError,
  DeliveryField,
  DeliveryRequest,
  DeliverySignature,
  DeliveryState,
  MillisecondsPerSecond,
  NotifierMessage,
  PermanentStatus,
  RedirectPolicy,
  RedirectStatus,
  RetryableClientStatus,
};
