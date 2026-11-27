import type { PlatformConfig } from "@app/core/config/config.types";
import type { DatabaseError } from "@app/core/errors/error.types";
import {
  HttpErrorCode,
  HttpErrorMessage,
  HttpParameter,
  HttpRoute,
} from "@app/core/http/http.constants";
import type { AppRuntime } from "@app/core/runtime/runtime.types";
import { SecurityService } from "@app/core/security/security.service";
import { JobRepository } from "@app/infrastructure/database/repository/job-repository.service";
import type { JobRepositoryShape } from "@app/modules/jobs/job.interface";
import type { Job } from "@app/modules/jobs/job.types";
import {
  InitialSubscriberSequence,
  OpenSocketState,
  ProgressCloseCode,
  ProgressCloseReason,
} from "@app/modules/jobs/progress/progress.constants";
import {
  isTerminalFrame,
  toProgressFrame,
} from "@app/modules/jobs/progress/progress.frame";
import type { ProgressFrame } from "@app/modules/jobs/progress/progress.types";
import { releaseUpgradedConnections } from "@app/modules/jobs/progress/progress-shutdown.helpers";
import websocketPlugin from "@fastify/websocket";
import { HttpStatus } from "@nestjs/common";
import type { FastifyAdapter } from "@nestjs/platform-fastify";
import { Effect, Option } from "effect";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";

/**
 * The half of a server-side socket this module uses.
 *
 * Written out rather than imported because the socket handed to the handler
 * comes from whichever WebSocket implementation the runtime substitutes -- Bun
 * supplies its own in place of the plugin's -- and naming the three methods
 * that are actually called says exactly what this depends on.
 */
interface ProgressSocket {
  readonly close: (code: number, reason: string) => void;
  readonly readyState: number;
  readonly send: (data: string) => void;
}

/** What one open subscription remembers between reads. */
interface SubscriptionState {
  lastSequence: number;
}

/**
 * Reads one job through the runtime, leaving a database failure to the caller.
 *
 * @param {string} jobId - Job the subscriber named in the URL.
 * @returns {Effect.Effect<Option.Option<Job>, DatabaseError, JobRepository>} The job, when it exists.
 */
const readJob = (
  jobId: string,
): Effect.Effect<Option.Option<Job>, DatabaseError, JobRepository> =>
  JobRepository.pipe(
    Effect.flatMap(
      (
        repository: JobRepositoryShape,
      ): Effect.Effect<Option.Option<Job>, DatabaseError> =>
        repository.getById(jobId),
    ),
  );

/**
 * Sends one frame when the job has moved past what this subscriber has seen.
 *
 * The sequence check is here as well as in the consumer because the platform
 * re-reads the row on a timer: most reads find nothing new, and a frame per
 * tick regardless would turn a courtesy into a firehose.
 *
 * @param {ProgressSocket} socket - Open subscriber socket.
 * @param {SubscriptionState} state - What this subscriber has been sent.
 * @param {Job} job - Job as it stands right now.
 * @returns {void} The socket is written to in place.
 */
const deliver = (
  socket: ProgressSocket,
  state: SubscriptionState,
  job: Job,
): void => {
  const frame: Option.Option<ProgressFrame> = toProgressFrame(job);
  if (Option.isNone(frame) || frame.value.sequence <= state.lastSequence) {
    return;
  }
  state.lastSequence = frame.value.sequence;
  socket.send(JSON.stringify(frame.value));
  if (isTerminalFrame(frame.value)) {
    socket.close(ProgressCloseCode.normal, ProgressCloseReason.finished);
  }
};

/**
 * Reads a snapshot on connect, then follows the job while the socket is open.
 *
 * The row is re-read rather than pushed to. That makes the snapshot a
 * subscriber gets on connect and the stream it gets afterwards one code path,
 * where a push bus needs both a bus and a separate catch-up branch -- and the
 * catch-up branch is the one that only runs on reconnect, so it is the least
 * exercised and the most likely to be wrong. The cost is one primary-key read
 * per open socket per tick against a local file.
 *
 * @param {ProgressSocket} socket - Freshly upgraded subscriber socket.
 * @param {string} jobId - Job the subscriber named in the URL.
 * @param {AppRuntime} runtime - Runtime the repository lives in.
 * @param {number} intervalMs - How often the row is re-read.
 * @returns {void} The subscription runs until the socket closes.
 */
const followJob = (
  socket: ProgressSocket,
  jobId: string,
  runtime: AppRuntime,
  intervalMs: number,
): void => {
  const state: SubscriptionState = {
    lastSequence: InitialSubscriberSequence,
  };
  let reading: boolean = false;
  const poll = (): void => {
    if (socket.readyState !== OpenSocketState) {
      clearInterval(timer);
      return;
    }
    if (reading) return;
    reading = true;
    runtime.runPromise(readJob(jobId)).then(
      (found: Option.Option<Job>): void => {
        reading = false;
        if (socket.readyState !== OpenSocketState) return;
        if (Option.isNone(found)) {
          clearInterval(timer);
          socket.close(
            ProgressCloseCode.policy,
            ProgressCloseReason.unknownJob,
          );
          return;
        }
        deliver(socket, state, found.value);
      },
      // A database blip is not news about the job. The socket stays open and
      // the next tick asks again, because the alternative -- closing -- looks
      // to a subscriber exactly like the job having ended.
      (): void => {
        reading = false;
      },
    );
  };
  const timer: Timer = setInterval(poll, intervalMs);
  poll();
};

/**
 * Refuses the upgrade unless the caller presents the credential.
 *
 * Checked before the upgrade rather than after, so a caller without one is
 * told 401 by HTTP instead of being handed a socket that closes on them. It
 * goes through `SecurityService.authorize` rather than reading the header
 * here: a second bearer check written at the socket would be a second place
 * for the auth mode to be read wrongly.
 *
 * @param {AppRuntime} runtime - Runtime the security service lives in.
 * @param {FastifyRequest} request - Upgrade request as received.
 * @param {FastifyReply} reply - Reply used only to refuse.
 * @returns {Promise<unknown>} Nothing when allowed, the refusal when not.
 */
const authorizeUpgrade = async (
  runtime: AppRuntime,
  request: FastifyRequest,
  reply: FastifyReply,
): Promise<unknown> => {
  const allowed: boolean = await runtime
    .runPromise(
      SecurityService.pipe(
        Effect.flatMap(
          (security): Effect.Effect<void, unknown> =>
            security.authorize(request.headers.authorization),
        ),
      ),
    )
    .then(
      (): boolean => true,
      (): boolean => false,
    );
  return allowed
    ? undefined
    : reply.code(HttpStatus.UNAUTHORIZED).send({
        code: HttpErrorCode.unauthorized,
        message: HttpErrorMessage.unauthorized,
      });
};

/**
 * Teaches Fastify to stream one job's progress over a WebSocket.
 *
 * Registered on the adapter before Nest wraps it, and the ordering is
 * load-bearing twice over. The plugin and the route go inside one encapsulated
 * scope because the plugin installs the `onRoute` hook that turns
 * `websocket: true` into an upgrade, and Fastify applies such hooks only to
 * routes registered after them -- register the plugin and the route as
 * siblings and the route silently stays an ordinary GET, answering the
 * upgrade with a 500 from a handler that was passed a request where it
 * expected a socket. The shutdown repair goes on before any route for the
 * mirror-image reason.
 *
 * @param {FastifyAdapter} adapter - Fastify HTTP adapter being configured.
 * @param {AppRuntime} runtime - Runtime the repository and security live in.
 * @param {PlatformConfig} config - Fully validated startup configuration.
 * @returns {void} The adapter is configured in place.
 */
const registerProgressSocket = (
  adapter: FastifyAdapter,
  runtime: AppRuntime,
  config: PlatformConfig,
): void => {
  // `@nestjs/platform-fastify` pins its own copy of Fastify, and
  // `@fastify/websocket` declares `websocket: true` and the handler signature
  // against the other one. They are the same object at runtime and
  // structurally incompatible at compile time -- the same mismatch the image
  // parser works around by leaving its handler parameters unannotated. Named
  // once here so the whole clash is one line rather than one per call.
  const instance: FastifyInstance =
    adapter.getInstance() as unknown as FastifyInstance;
  const state = { upgraded: false };
  releaseUpgradedConnections(instance, (): boolean => state.upgraded);
  instance.register(async (scoped: FastifyInstance): Promise<void> => {
    await scoped.register(websocketPlugin);
    scoped.get(
      HttpRoute.jobEvents,
      {
        preValidation: (
          request: FastifyRequest,
          reply: FastifyReply,
        ): Promise<unknown> => authorizeUpgrade(runtime, request, reply),
        websocket: true,
      },
      (socket, request): void => {
        state.upgraded = true;
        const parameters = request.params as Partial<Record<string, string>>;
        followJob(
          socket as unknown as ProgressSocket,
          parameters[HttpParameter.jobId] ?? "",
          runtime,
          config.queue.pollIntervalMs,
        );
      },
    );
  });
};

export type { ProgressSocket, SubscriptionState };
export {
  authorizeUpgrade,
  deliver,
  followJob,
  readJob,
  registerProgressSocket,
};
