import { HttpHeader, HttpSegment } from "@app/core/http/http.constants";
import type { ProgressFrame } from "@app/modules/jobs/progress/progress.types";
import { Predicate } from "effect";

/** The scheme of the base URL, swapped for the socket one. */
const HttpSchemePattern: RegExp = /^http/u;

/** How long a test waits for a frame before declaring the socket silent. */
const FrameWaitMs: number = 2500;

/** A poll interval longer than the snapshot test is willing to wait. */
const SlowSocketPollMs: number = 3000;

/** Close code reported when a socket ended without one. */
const NoCloseCode: number = -1;

/** Wire values used by the local WebSocket and HTTP upload fixtures. */
const ProgressFixture = {
  connectionClose: "Connection: close",
  frame: "frame",
  frameNotReceived: "no progress frame matched before the deadline",
} as const;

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
  const updates: EventTarget = new EventTarget();
  const headers: Record<string, string> = Predicate.isUndefined(authorization)
    ? {}
    : { [HttpHeader.authorization]: authorization };
  const socket: WebSocket = new WebSocket(progressUrl(baseUrl, jobId), {
    headers,
  } as unknown as string[]);
  socket.addEventListener("message", (event: MessageEvent): void => {
    frames.push(JSON.parse(String(event.data)) as ProgressFrame);
    updates.dispatchEvent(new Event(ProgressFixture.frame));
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
      const current: ProgressFrame | undefined = frames.find(predicate);
      if (Predicate.isNotUndefined(current)) return Promise.resolve(current);
      const next: PromiseWithResolvers<ProgressFrame> =
        Promise.withResolvers<ProgressFrame>();
      const timeout: Timer = setTimeout((): void => {
        updates.removeEventListener(ProgressFixture.frame, changed);
        next.reject(new Error(ProgressFixture.frameNotReceived));
      }, FrameWaitMs);
      /**
       * Delivers the first frame that matches the waiting test.
       * @return {void} Resolves and removes the event listener.
       */
      const changed = (): void => {
        const found: ProgressFrame | undefined = frames.find(predicate);
        if (Predicate.isUndefined(found)) return;
        clearTimeout(timeout);
        updates.removeEventListener(ProgressFixture.frame, changed);
        next.resolve(found);
      };
      updates.addEventListener(ProgressFixture.frame, changed);
      return next.promise;
    },
  };
};

export type { ProgressSubscription };
export { NoCloseCode, progressUrl, SlowSocketPollMs, subscribeToProgress };
