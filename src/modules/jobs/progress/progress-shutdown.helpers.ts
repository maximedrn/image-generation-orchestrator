import { HttpHeader } from "@app/core/http/http.constants";
import { ProgressDrain } from "@app/modules/jobs/progress/progress.constants";
import type { FastifyInstance, FastifyRequest } from "fastify";

/**
 * Waits until tracked HTTP requests finish or the shutdown bound elapses.
 * @return {Promise<void>} A drained listener or expiration of its deadline.
 */
type WaitForIdleHttp = () => Promise<void>;

/**
 * Whether a request asked to leave HTTP behind.
 *
 * An upgrade is answered by hijacking the connection, so it passes `onRequest`
 * and never reaches `onResponse`. Counting one would leave the tally
 * permanently above zero and make every shutdown wait out its whole bound.
 *
 * @param {FastifyRequest} request - Request entering or leaving the server.
 * @returns {boolean} Whether the request is a protocol upgrade.
 */
const isUpgrade = (request: FastifyRequest): boolean =>
  typeof request.headers[HttpHeader.upgrade] === "string";

/**
 * Counts the ordinary HTTP requests currently being answered.
 *
 * The hooks are added at the root of the instance and before any route, which
 * is the only position from which they see every request: Fastify binds hooks
 * to a route when the route is registered, so hooks added afterwards apply to
 * nothing that already exists.
 *
 * @param {FastifyInstance} instance - Server being instrumented.
 * @return {WaitForIdleHttp} A waiter notified by the last response.
 */
const trackInFlightRequests = (instance: FastifyInstance): WaitForIdleHttp => {
  let inFlight: number = ProgressDrain.idle;
  let drained: VoidFunction | undefined;
  instance.addHook(
    ProgressDrain.requestHook,
    (request: FastifyRequest, _reply: unknown, done: () => void): void => {
      if (!isUpgrade(request)) inFlight += ProgressDrain.requestStep;
      done();
    },
  );
  instance.addHook(
    ProgressDrain.responseHook,
    (request: FastifyRequest, _reply: unknown, done: () => void): void => {
      if (!isUpgrade(request)) {
        inFlight -= ProgressDrain.requestStep;
        if (inFlight === ProgressDrain.idle) drained?.();
      }
      done();
    },
  );
  /**
   * Waits for active requests until the shutdown deadline expires.
   * @return {Promise<void>} Completion of the tracked requests.
   */
  const wait = (): Promise<void> => {
    if (inFlight <= ProgressDrain.idle) return Promise.resolve();
    return new Promise<void>((resolve: VoidFunction): void => {
      const deadline: Timer = setTimeout(
        (): void => drained?.(),
        ProgressDrain.timeoutMs,
      );
      drained = (): void => {
        drained = undefined;
        clearTimeout(deadline);
        resolve();
      };
    });
  };
  return wait;
};

/**
 * Makes the listener come down again once a socket has been upgraded.
 *
 * Bun keeps counting an upgraded connection after the WebSocket on top of it
 * is gone -- the socket is removed from the server's client set and the raw
 * socket can be destroyed, and `close` still never calls back. The one lever
 * that releases it is `closeAllConnections`, which releases every other
 * connection too, so this waits for the ordinary requests to finish before
 * pulling it. Without any of this the process simply never exits: `close`
 * hangs forever the first time anyone has opened a progress socket.
 *
 * Armed only when a socket has actually been upgraded. A deployment nobody
 * subscribes to shuts down exactly as it did before this existed.
 *
 * @param {FastifyInstance} instance - Server whose shutdown is being repaired.
 * @param {() => boolean} wasUpgraded - Whether any socket was ever upgraded.
 * @returns {void} The instance is instrumented in place.
 */
const releaseUpgradedConnections = (
  instance: FastifyInstance,
  wasUpgraded: () => boolean,
): void => {
  /**
   * Waits for the tracked requests before closing their connections.
   * @return {Promise<void>} Completion of the shutdown drain.
   */
  const drain: WaitForIdleHttp = trackInFlightRequests(instance);
  instance.addHook("preClose", async (): Promise<void> => {
    if (!wasUpgraded()) return;
    await drain();
    await Bun.sleep(ProgressDrain.flushMs);
    instance.server.closeAllConnections();
  });
};

export type { WaitForIdleHttp };
export { isUpgrade, releaseUpgradedConnections, trackInFlightRequests };
