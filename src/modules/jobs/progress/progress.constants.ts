import { LifecycleState } from "@app/core/lifecycle/lifecycle.constants";

/**
 * Frame types the progress socket emits.
 *
 * Three of the five are the terminal state words, spelled from
 * `LifecycleState` for the same reason `JobStatus` is: the words are shared,
 * the vocabularies are not, and a rename in one must not silently reinterpret
 * the other. `started` and `progress` have no durable state behind them --
 * they both describe a running job, and only the presence of a sampling count
 * separates them.
 */
const ProgressEventType = {
  cancelled: LifecycleState.cancelled,
  failed: LifecycleState.failed,
  progress: "progress",
  started: "started",
  succeeded: LifecycleState.succeeded,
} as const;

/**
 * The sequence a subscriber assumes it has already seen.
 *
 * A job at this number owes nothing: no frame carrying it could be newer than
 * what a fresh subscriber already discards, so a queued job is silent rather
 * than sending something the client is required to ignore.
 */
const InitialSubscriberSequence: number = 0;

/** Separator between the job and the sequence inside one frame's identity. */
const ProgressEventIdSeparator: string = ":";

/** `WebSocket.readyState` value meaning the peer can still be written to. */
const OpenSocketState: number = 1;

/**
 * Close codes the progress socket uses.
 *
 * `policy` covers both refusals a connected socket can make -- an unknown job
 * and a platform going away -- because neither is a protocol error and neither
 * is the client's fault.
 */
const ProgressCloseCode = {
  normal: 1000,
  policy: 1008,
  retry: 1013,
} as const;

/** Close reasons, so an operator reading a log knows which case fired. */
const ProgressCloseReason = {
  finished: "job reached a terminal state",
  shuttingDown: "platform is shutting down",
  unavailable: "job state temporarily unavailable",
  unknownJob: "unknown job",
} as const;

/**
 * How long shutdown waits for in-flight HTTP before forcing the listener down.
 *
 * A bound, not a promise to wait: the wait ends the moment nothing is being
 * answered, which on a quiet process is immediately. It exists because the
 * only lever that releases an upgraded connection also destroys every other
 * one, so requests that are mid-flight get this long to finish first.
 */
const ProgressDrain = {
  flushMs: 100,
  idle: 0,
  requestHook: "onRequest",
  requestStep: 1,
  responseHook: "onResponse",
  timeoutMs: 5000,
} as const;

/** Socket event used to release a disconnected progress subscriber. */
const ProgressSocketEvent = {
  close: "close",
} as const;

export {
  InitialSubscriberSequence,
  OpenSocketState,
  ProgressCloseCode,
  ProgressCloseReason,
  ProgressDrain,
  ProgressEventIdSeparator,
  ProgressEventType,
  ProgressSocketEvent,
};
