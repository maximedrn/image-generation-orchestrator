import type { JobCreateRequest } from "@app/modules/jobs/job.types";
import { Predicate } from "effect";

/**
 * What makes two submissions the same request.
 *
 * An idempotency key on its own cannot tell a retry from a mistake: the caller
 * controls it, and reusing one for different work is a thing that happens. The
 * hash is what distinguishes them, so what goes into it is the whole decision.
 *
 * Everything that describes the generation is material -- model, prompt,
 * dimensions, seed, sampler, the referenced images. Change any of them and you
 * are asking for a different image, which is a conflict rather than a retry.
 *
 * `callbackUrl` is excluded, for the same reason the segmentation service
 * excludes its own. It is the one field a caller can honestly change between
 * attempts -- a first try aimed at a receiver that has since moved, a retry
 * aimed at the new one -- and treating that as a conflict would refuse the
 * retry the mechanism exists to allow. The consequence is worth naming: a
 * replay answers with the first job, so the *first* callback URL is the one
 * that gets the result.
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

/** Request fields deliberately kept out of the digest. */
const ExcludedField = {
  callbackUrl: "callbackUrl",
} as const;

/**
 * Drops the fields a retry is allowed to differ in.
 *
 * @param {JobCreateRequest} request - Request decoded at the boundary.
 * @returns {Record<string, unknown>} The request without its excluded fields.
 */
const material = (request: JobCreateRequest): Record<string, unknown> =>
  Object.fromEntries(
    Object.entries(request).filter(
      ([key]: [string, unknown]): boolean =>
        !Object.values(ExcludedField).some(
          (excluded: string): boolean => excluded === key,
        ),
    ),
  );

/**
 * Digests the parts of a request that make it the request it is.
 *
 * @param {JobCreateRequest} request - Request decoded at the boundary.
 * @returns {string} A hex SHA-256 digest.
 */
const requestHash = (request: JobCreateRequest): string =>
  new Bun.CryptoHasher(HashSettings.algorithm)
    .update(JSON.stringify(canonical(material(request))))
    .digest(HashSettings.encoding);

export { canonical, ExcludedField, HashSettings, material, requestHash };
