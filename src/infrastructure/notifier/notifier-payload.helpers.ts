import { resultUrl } from "@app/core/http/http-url.helpers";
import type { CallbackPayload } from "@app/infrastructure/notifier/notifier.types";
import { JobMessage, JobStatus } from "@app/modules/jobs/job.constants";
import type { JobStatusValue } from "@app/modules/jobs/job.types";

/**
 * Everything the sender needs to describe one terminal outcome.
 *
 * Gathered inside the transaction that ends the job, because that is the only
 * moment the outcome is certainly the one being reported. Reading it back later
 * would race a retention pass.
 */
interface TerminalOutcome {
  readonly eventId: string;
  readonly failed: boolean;
  readonly jobId: string;
  readonly occurredAt: string;
  readonly publicBaseUrl: string;
  readonly resultIndexes: readonly number[];
  readonly status: JobStatusValue;
}

/**
 * Builds the body owed to a receiver for one terminal outcome.
 *
 * Absent fields are omitted rather than sent as null. `resultUrls` on a failed
 * job and `error` on a succeeded one are not empty values, they are questions
 * that do not apply, and a receiver decoding a strict schema should not have to
 * accept nulls to say so.
 *
 * @param {TerminalOutcome} outcome - What the job ended as.
 * @returns {CallbackPayload} Body to sign and send.
 */
const buildPayload = (outcome: TerminalOutcome): CallbackPayload => ({
  ...(outcome.status === JobStatus.succeeded
    ? {
        resultUrls: outcome.resultIndexes.map(
          (index: number): string =>
            `${outcome.publicBaseUrl}${resultUrl(outcome.jobId, index)}`,
        ),
      }
    : {}),
  // The same public message the polling API gives, not the engine's own words.
  // A caller should not learn more about the platform's internals from asking
  // to be told than from asking, and the engine's message is written for an
  // operator reading a log, not for the outside.
  ...(outcome.failed ? { error: JobMessage.generationFailed } : {}),
  eventId: outcome.eventId,
  jobId: outcome.jobId,
  occurredAt: outcome.occurredAt,
  type: outcome.status,
});

/**
 * Freezes a payload into the exact bytes that will be signed and sent.
 *
 * Stored rather than rebuilt per attempt. The signature covers bytes, and what
 * the caller is owed is the outcome as it stood when the job ended -- rebuilding
 * it on attempt four would let a retention pass that removed a result quietly
 * change the body between attempts.
 *
 * @param {CallbackPayload} payload - Body to freeze.
 * @returns {string} Serialized body.
 */
const serializePayload = (payload: CallbackPayload): string =>
  JSON.stringify(payload);

export type { TerminalOutcome };
export { buildPayload, serializePayload };
