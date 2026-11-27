import { HttpHeader, HttpSegment } from "@app/core/http/http.constants";
import type { ProgressFrame } from "@app/modules/jobs/progress/progress.types";
import { Predicate } from "effect";

/** The scheme of the base URL, swapped for the socket one. */
const HttpSchemePattern: RegExp = /^http/u;

/** How long a test waits for a frame before declaring the socket silent. */
const FrameWaitMs: number = 2500;

/** A poll interval longer than the snapshot test is willing to wait. */
const SlowSocketPollMs: number = 3000;

/** How often a waiting test re-inspects what has arrived. */
const FrameCheckMs: number = 5;

/** Close code reported when a socket ended without one. */
const NoCloseCode: number = -1;

/** One open subscription and everything a test asserts against it. */
interface ProgressSubscription {
  readonly closed: Promise<number>;
  readonly frames: readonly ProgressFrame[];
  readonly stop: () => void;
  readonly waitFor: (
    predicate: (frame: ProgressFrame) => boolean,
  ) => Promise<ProgressFrame>;
}

/**
 * Builds the socket URL from the HTTP base, as the consumer does.
 *
 * Derived rather than written out, so a test cannot keep passing against a
 * route the platform has stopped serving.
 *
 * @param {string} baseUrl - Base URL the listener answers on.
 * @param {string} jobId - Job to subscribe to.
 * @returns {string} Absolute `ws://` URL of the progress socket.
 */
const progressUrl = (baseUrl: string, jobId: string): string =>
  `${baseUrl.replace(HttpSchemePattern, "ws")}/${HttpSegment.apiVersion}/${HttpSegment.jobs}/${jobId}/${HttpSegment.events}`;

/**
 * Opens one progress socket and records everything it is sent.
 *
 * @param {string} baseUrl - Base URL the listener answers on.
 * @param {string} jobId - Job to subscribe to.
 * @param {string | undefined} authorization - Credential, when one is presented.
 * @returns {ProgressSubscription} Live subscription.
 */
const subscribeToProgress = (
  baseUrl: string,
  jobId: string,
  authorization?: string,
): ProgressSubscription => {
  const frames: ProgressFrame[] = [];
  const headers: Record<string, string> = Predicate.isUndefined(authorization)
    ? {}
    : { [HttpHeader.authorization]: authorization };
  const socket: WebSocket = new WebSocket(progressUrl(baseUrl, jobId), {
    headers,
  } as unknown as string[]);
  socket.addEventListener("message", (event: MessageEvent): void => {
    frames.push(JSON.parse(String(event.data)) as ProgressFrame);
  });
  const closed: Promise<number> = new Promise<number>((resolve): void => {
    socket.addEventListener("close", (event: CloseEvent): void => {
      resolve(event.code);
    });
    // A refused upgrade never opens, so it reports an error rather than a
    // close. Both mean "this subscription is over" to a waiting test.
    socket.addEventListener("error", (): void => {
      resolve(NoCloseCode);
    });
  });
  return {
    closed,
    frames,
    stop: (): void => {
      socket.close();
    },
    waitFor: (
      predicate: (frame: ProgressFrame) => boolean,
    ): Promise<ProgressFrame> => {
      const deadline: number = Date.now() + FrameWaitMs;
      const attempt = async (): Promise<ProgressFrame> => {
        const found: ProgressFrame | undefined = frames.find(predicate);
        if (Predicate.isNotUndefined(found)) return found;
        if (Date.now() >= deadline) {
          throw new Error(`no frame matched within ${FrameWaitMs}ms`);
        }
        await Bun.sleep(FrameCheckMs);
        return attempt();
      };
      return attempt();
    },
  };
};

export type { ProgressSubscription };
export { NoCloseCode, progressUrl, SlowSocketPollMs, subscribeToProgress };
