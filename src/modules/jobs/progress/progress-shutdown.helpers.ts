import { HttpHeader } from "@app/core/http/http.constants";
import { ProgressDrain } from "@app/modules/jobs/progress/progress.constants";
import type { FastifyInstance, FastifyRequest } from "fastify";

/** Reads how many requests are still being answered. */
type InFlightCount = () => number;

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
 * @returns {InFlightCount} Reader of the current in-flight count.
 */
const trackInFlightRequests = (instance: FastifyInstance): InFlightCount => {
  const state = { inFlight: 0 };
  instance.addHook(
    "onRequest",
    (request: FastifyRequest, _reply: unknown, done: () => void): void => {
      if (!isUpgrade(request)) state.inFlight += 1;
      done();
    },
  );
  instance.addHook(
    "onResponse",
    (request: FastifyRequest, _reply: unknown, done: () => void): void => {
      if (!isUpgrade(request)) state.inFlight -= 1;
      done();
    },
  );
  return (): number => state.inFlight;
};

/**
 * Waits until nothing is being answered, or until the bound runs out.
 *
 * @param {InFlightCount} inFlight - Reader of the current in-flight count.
 * @param {number} deadline - Instant after which the wait gives up.
 * @returns {Promise<void>} Resolves once HTTP is idle or the bound elapses.
 */
const waitForIdleHttp = async (
  inFlight: InFlightCount,
  deadline: number = Date.now() + ProgressDrain.timeoutMs,
): Promise<void> => {
  if (inFlight() <= 0 || Date.now() >= deadline) return;
  await Bun.sleep(ProgressDrain.pollIntervalMs);
  return waitForIdleHttp(inFlight, deadline);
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
  const inFlight: InFlightCount = trackInFlightRequests(instance);
  instance.addHook("preClose", async (): Promise<void> => {
    if (!wasUpgraded()) return;
    await waitForIdleHttp(inFlight);
    instance.server.closeAllConnections();
  });
};

export type { InFlightCount };
export {
  isUpgrade,
  releaseUpgradedConnections,
  trackInFlightRequests,
  waitForIdleHttp,
};
