import type { JobCreateRequest } from "@app/modules/jobs/job.types";
import { Predicate } from "effect";

/**
 * What makes two submissions the same request.
 *
 * An idempotency key on its own cannot tell a retry from a mistake: the caller
 * controls it, and reusing one for different work is a thing that happens. The
 * hash is what distinguishes them, so what goes into it is the whole decision.
 *
 * Everything in the request body is material. A generation is defined entirely
 * by what was asked for -- model, prompt, dimensions, seed, sampler, the
 * referenced images -- and there is no field a caller can honestly change while
 * meaning the same job. That is what makes this simpler than the segmentation
 * service's equivalent, which has to exclude a callback URL.
 *
 * Keys are sorted before serializing, so two bodies that differ only in the
 * order JSON happened to arrive in hash the same. A client library that
 * reorders its own output between attempts is not making a different request.
 */

/** Algorithm and encoding of the digest, named so the contract is readable. */
const HashSettings = {
  algorithm: "sha256",
  encoding: "hex",
} as const;

/**
 * Serializes a value with object keys in a stable order.
 *
 * Recursive, because a request nests: reordering only the top level would let
 * two identical bodies hash differently on a nested sampler block.
 *
 * @param {unknown} value - Any JSON-representable value.
 * @returns {unknown} The same value with every object's keys sorted.
 */
const canonical = (value: unknown): unknown => {
  if (Array.isArray(value)) return value.map(canonical);
  if (Predicate.isNullable(value) || typeof value !== "object") return value;
  return Object.fromEntries(
    Object.entries(value as Record<string, unknown>)
      .sort(([left]: [string, unknown], [right]: [string, unknown]): number =>
        left.localeCompare(right),
      )
      .map(([key, nested]: [string, unknown]): [string, unknown] => [
        key,
        canonical(nested),
      ]),
  );
};

/**
 * Digests the parts of a request that make it the request it is.
 *
 * @param {JobCreateRequest} request - Request decoded at the boundary.
 * @returns {string} A hex SHA-256 digest.
 */
const requestHash = (request: JobCreateRequest): string =>
  new Bun.CryptoHasher(HashSettings.algorithm)
    .update(JSON.stringify(canonical(request)))
    .digest(HashSettings.encoding);

export { canonical, HashSettings, requestHash };
