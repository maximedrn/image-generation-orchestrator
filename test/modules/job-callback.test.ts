import { describe, expect, test } from "bun:test";
import type { PlatformConfig } from "@app/core/config/config.types";
import { ErrorTag } from "@app/core/errors/error.constants";
import { JobMessage, JobSchemaLimits } from "@app/modules/jobs/job.constants";
import type { JobCreateRequest } from "@app/modules/jobs/job.types";
import { JobCreateRequestSchema } from "@app/modules/jobs/request/job.schema";
import { createJobServiceFixture } from "@test/fixtures/job-service.fixture";
import {
  createPlatformConfigFixture,
  JobRequestFixture,
  TestCallback,
} from "@test/fixtures/platform.fixture";
import { TestTempRoot } from "@test/fixtures/test.constants";
import { Cause, Effect, Exit, Option, Schema } from "effect";

/** What a submission answers with, success or a tagged failure. */
type SubmissionExit = Exit.Exit<unknown, { readonly _tag: string }>;

/**
 * Where a caller in these tests asks to be told.
 *
 * A public literal, so the address guard resolves it locally and the suite does
 * not depend on the network.
 */
const ReceiverUrl: string = "https://93.184.216.34/hook";

/** Caller identity the rate limiter keys on. */
const Caller: string = "callback-tests";

/**
 * Builds a configuration whose callback secret is chosen per scenario.
 *
 * @param {string} secret - Signing secret, empty for a deployment without one.
 * @returns {PlatformConfig} Complete configuration.
 */
const configWithSecret = (secret: string): PlatformConfig => {
  const base: PlatformConfig = createPlatformConfigFixture(
    `${TestTempRoot}/job-callback-${crypto.randomUUID()}`,
  );
  return { ...base, callbacks: { ...base.callbacks, secret } };
};

/**
 * Submits one request against a service built with the given secret.
 *
 * @param {string} secret - Signing secret of the deployment.
 * @param {JobCreateRequest} request - Submission to make.
 * @returns {Promise<SubmissionExit>} Outcome.
 */
const submitWith = (
  secret: string,
  request: JobCreateRequest,
): Promise<SubmissionExit> =>
  Effect.runPromiseExit(
    createJobServiceFixture(configWithSecret(secret)).pipe(
      Effect.flatMap((fixture) => fixture.service.submit(request, Caller)),
    ),
  );

/**
 * Reads the tag of the error a submission failed with.
 *
 * @param {SubmissionExit} exit - Submission outcome.
 * @returns {string} The failure tag, or an empty string when it succeeded.
 */
const failureTag = (exit: SubmissionExit): string =>
  Exit.isFailure(exit)
    ? Option.match(Cause.failureOption(exit.cause), {
        onNone: (): string => "",
        onSome: (error: { readonly _tag: string }): string => error._tag,
      })
    : "";

describe("asking to be told how a job ended", (): void => {
  test("accepts a callback URL when the deployment can sign", async (): Promise<void> => {
    const exit: SubmissionExit = await submitWith(TestCallback.secret, {
      ...JobRequestFixture,
      callbackUrl: ReceiverUrl,
    });

    expect(Exit.isSuccess(exit)).toBe(true);
  });

  test("refuses one the deployment could never sign", async (): Promise<void> => {
    // Refused rather than accepted and quietly ignored: a caller who is never
    // told cannot tell that apart from a job still running, and would wait
    // forever. Told now, they can poll instead.
    const exit: SubmissionExit = await submitWith("", {
      ...JobRequestFixture,
      callbackUrl: ReceiverUrl,
    });

    // The tag matters, not just that it failed: an unrelated failure would
    // satisfy `isFailure` and this test would stop meaning anything.
    expect(failureTag(exit)).toBe(ErrorTag.invalidRequest);
  });

  test("names the reason, so the caller knows to poll instead", (): void => {
    expect(JobMessage.callbackUnavailable).toContain("Poll the job instead");
  });

  test("still accepts a job that never asked, on the same deployment", async (): Promise<void> => {
    // A platform with no signing secret is not a broken platform. Polling stays
    // a first-class way to use it.
    const exit: SubmissionExit = await submitWith("", JobRequestFixture);

    expect(Exit.isSuccess(exit)).toBe(true);
  });
});

describe("the idempotency key a request may carry", (): void => {
  test("refuses a key longer than the ledger should store", async (): Promise<void> => {
    // The key becomes half a primary key. Left unbounded, one header would
    // decide how much a row costs.
    const exit: SubmissionExit = await Effect.runPromiseExit(
      createJobServiceFixture(configWithSecret(TestCallback.secret)).pipe(
        Effect.flatMap((fixture) =>
          fixture.service.submit(JobRequestFixture, Caller, {
            key: "k".repeat(JobSchemaLimits.idempotencyKeyMax + 1),
            requestHash: "hash",
            scope: "caller-a",
          }),
        ),
      ),
    );

    expect(failureTag(exit)).toBe(ErrorTag.invalidRequest);
  });

  test("accepts one at the limit", async (): Promise<void> => {
    const exit: SubmissionExit = await Effect.runPromiseExit(
      createJobServiceFixture(configWithSecret(TestCallback.secret)).pipe(
        Effect.flatMap((fixture) =>
          fixture.service.submit(JobRequestFixture, Caller, {
            key: "k".repeat(JobSchemaLimits.idempotencyKeyMax),
            requestHash: "hash",
            scope: "caller-a",
          }),
        ),
      ),
    );

    expect(Exit.isSuccess(exit)).toBe(true);
  });
});

describe("the callback URL a request may carry", (): void => {
  test("accepts an absolute http or https URL", (): void => {
    for (const callbackUrl of [
      "https://receiver.test/hook",
      "http://127.0.0.1:9000/hook",
    ]) {
      expect(
        Schema.is(JobCreateRequestSchema)({
          ...JobRequestFixture,
          callbackUrl,
        }),
      ).toBe(true);
    }
  });

  test("refuses a scheme the platform should not be asked to fetch", (): void => {
    // The platform issues this request itself, so an unrestricted scheme list
    // turns a submission into an instruction to fetch whatever the caller names.
    for (const callbackUrl of [
      "file:///etc/passwd",
      "gopher://receiver.test/",
      "not a url at all",
      "/relative/hook",
    ]) {
      expect(
        Schema.is(JobCreateRequestSchema)({
          ...JobRequestFixture,
          callbackUrl,
        }),
      ).toBe(false);
    }
  });

  test("names the failure so the refusal is readable", (): void => {
    expect(JobMessage.callbackUrlInvalid).toContain("absolute http or https");
    expect(ErrorTag.invalidRequest).toBe("InvalidRequestError");
  });
});
