import { describe, expect, test } from "bun:test";
import {
  canonical,
  requestHash,
} from "@app/modules/jobs/admission/job-hashing.helpers";
import type { JobCreateRequest } from "@app/modules/jobs/job.types";
import { JobRequestFixture } from "@test/fixtures/platform.fixture";

/**
 * What the digest decides.
 *
 * An idempotency key on its own cannot tell a retry from a mistake: the caller
 * controls it. The hash is what distinguishes them, so these are the tests that
 * pin which differences are a different request and which are not.
 */
describe("request hashing", (): void => {
  test("gives the same request the same digest", (): void => {
    // A retry sends the same body. If this were unstable, every retry would
    // read as a conflict and idempotency would refuse the thing it exists for.
    expect(requestHash(JobRequestFixture)).toBe(requestHash(JobRequestFixture));
  });

  test("ignores the order keys happened to arrive in", (): void => {
    // A client library that reorders its own output between attempts is not
    // making a different request.
    const reordered: JobCreateRequest = Object.fromEntries(
      Object.entries(JobRequestFixture).reverse(),
    ) as JobCreateRequest;
    expect(requestHash(reordered)).toBe(requestHash(JobRequestFixture));
  });

  test("changes when the prompt changes", (): void => {
    const other: JobCreateRequest = {
      ...JobRequestFixture,
      prompt: "something else entirely",
    };
    expect(requestHash(other)).not.toBe(requestHash(JobRequestFixture));
  });

  test("changes when the seed changes", (): void => {
    // Everything describing the generation is material: ask for a different
    // image and you have made a different request, not a retry.
    const other: JobCreateRequest = { ...JobRequestFixture, seed: 43 };
    expect(requestHash(other)).not.toBe(requestHash(JobRequestFixture));
  });

  test("ignores the callback URL, so a moved receiver is still a retry", (): void => {
    // The one field a caller can honestly change between attempts: a first try
    // aimed at a receiver that has since moved, a retry aimed at the new one.
    // Treating that as a conflict would refuse the retry idempotency exists to
    // allow.
    const moved: JobCreateRequest = {
      ...JobRequestFixture,
      callbackUrl: "https://elsewhere.test/hook",
    };
    const original: JobCreateRequest = {
      ...JobRequestFixture,
      callbackUrl: "https://receiver.test/hook",
    };

    expect(requestHash(moved)).toBe(requestHash(original));
    expect(requestHash(moved)).toBe(requestHash(JobRequestFixture));
  });

  test("sorts nested objects too, not just the top level", (): void => {
    // Reordering only the top level would let two identical bodies hash
    // differently on a nested block.
    //
    // Built from entries rather than written as a literal: the disorder is the
    // input under test, and the formatter sorts literals -- which would leave
    // this comparing sorted to sorted and asserting nothing.
    const nested: unknown = Object.fromEntries([
      ["b", 1],
      [
        "a",
        Object.fromEntries([
          ["d", 2],
          ["c", 3],
        ]),
      ],
    ]);
    expect(canonical(nested)).toEqual({ a: { c: 3, d: 2 }, b: 1 });
  });

  test("leaves arrays in the order they were given", (): void => {
    // Order is meaning in a list. Sorting one would make two different
    // requests hash the same.
    expect(canonical([3, 1, 2])).toEqual([3, 1, 2]);
  });

  test("passes primitives and null through untouched", (): void => {
    expect(canonical(null)).toBeNull();
    expect(canonical(7)).toBe(7);
    expect(canonical("text")).toBe("text");
  });
});
