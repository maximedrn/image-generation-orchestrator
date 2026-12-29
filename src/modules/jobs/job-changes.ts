import { JobChangeSetting } from "@app/modules/jobs/job.constants";
import {
  Clock,
  Duration,
  Effect,
  Option,
  Queue,
  type Scope,
  Stream,
} from "effect";

/**
 * Registers one callback and returns its subscription finalizer.
 * @param {VoidFunction} changed - Callback to invoke on changes.
 * @return {VoidFunction} Removes the registered callback.
 */
type Subscriptions = (changed: VoidFunction) => VoidFunction;

/** SQLite commits and HTTP subscribers share this process. */
const observers: Map<string, Set<VoidFunction>> = new Map();
/** Local dispatcher and callback schedulers woken after durable writes. */
const queueObservers: Set<VoidFunction> = new Set();

/**
 * Subscribes one socket to an already authorized job.
 * @param {string} jobId - The observed job.
 * @param {VoidFunction} changed - Callback after a committed write.
 * @return {VoidFunction} Removes this socket's subscription.
 */
const watchJob = (jobId: string, changed: VoidFunction): VoidFunction => {
  const listeners: Set<VoidFunction> = observers.get(jobId) ?? new Set();
  listeners.add(changed);
  observers.set(jobId, listeners);
  /**
   * Releases one job subscriber.
   * @return {void} Removes the registered callback.
   */
  const unsubscribe = (): void => {
    listeners.delete(changed);
    if (listeners.size === JobChangeSetting.empty) observers.delete(jobId);
  };
  return unsubscribe;
};

/**
 * Wakes the dispatcher on work admission or after a slot is freed.
 * @param {VoidFunction} changed - Callback for a changed queue head.
 * @return {VoidFunction} Releases the observer.
 */
const watchQueue = (changed: VoidFunction): VoidFunction => {
  queueObservers.add(changed);
  /**
   * Releases one queue subscriber.
   * @return {void} Removes the registered callback.
   */
  const unsubscribe = (): void => {
    queueObservers.delete(changed);
  };
  return unsubscribe;
};

/**
 * Signals that the scheduler can reconsider work and capacity.
 * @return {void} Notifies active queue watchers.
 */
const publishQueue = (): void => {
  for (const listener of queueObservers) listener();
};

/**
 * Publishes an invalidation after its SQLite write has committed.
 * @param {string} jobId - The job that changed.
 * @param {boolean} queueChanged - Whether available work may have changed.
 * @return {void} Signals the interested job and queue consumers.
 */
const publishJob = (jobId: string, queueChanged: boolean = true): void => {
  const listeners: Set<VoidFunction> | undefined = observers.get(jobId);
  if (listeners) for (const listener of listeners) listener();
  if (queueChanged) publishQueue();
};

/**
 * Opens a scoped queue that collapses bursts into one notification.
 * @param {Subscriptions} subscribe - Registers a resource change callback.
 * @return {Effect.Effect<Queue.Queue<void>, never, Scope.Scope>} The queue.
 */
const subscribeQueue = (
  subscribe: Subscriptions,
): Effect.Effect<Queue.Queue<void>, never, Scope.Scope> =>
  Queue.sliding<void>(JobChangeSetting.buffer).pipe(
    Effect.tap(
      (
        wake: Queue.Queue<void>,
      ): Effect.Effect<VoidFunction, never, Scope.Scope> =>
        Effect.acquireRelease(
          Effect.sync(
            (): VoidFunction =>
              subscribe((): void => {
                Queue.unsafeOffer(wake, undefined);
              }),
          ),
          (stop: VoidFunction): Effect.Effect<void> => Effect.sync(stop),
        ),
    ),
  );

/**
 * Streams changes after one initial reconciliation of the current state.
 * @param {Subscriptions} subscribe - Registers a resource change callback.
 * @return {Stream.Stream<void>} Startup and committed change signals.
 */
const changesFrom = (subscribe: Subscriptions): Stream.Stream<void> =>
  Stream.unwrapScoped(
    subscribeQueue(subscribe).pipe(
      Effect.map(
        (wake: Queue.Queue<void>): Stream.Stream<void> =>
          Stream.concat(Stream.succeed(undefined), Stream.fromQueue(wake)),
      ),
    ),
  );

/**
 * Parks a scheduler until changes arrive or the saved deadline becomes due.
 * @param {Queue.Queue<void>} wake - Queued resource changes.
 * @param {Option.Option<string>} due - The next durable UTC deadline.
 * @return {Effect.Effect<void>} The next wake-up.
 */
const waitUntilDue = (
  wake: Queue.Queue<void>,
  due: Option.Option<string>,
): Effect.Effect<void> =>
  Option.isNone(due)
    ? Queue.take(wake)
    : Clock.currentTimeMillis.pipe(
        Effect.flatMap(
          (now: number): Effect.Effect<void> =>
            Effect.race(
              Queue.take(wake),
              Effect.sleep(
                Duration.millis(
                  Math.max(JobChangeSetting.empty, Date.parse(due.value) - now),
                ),
              ),
            ),
        ),
      );

/**
 * Runs on notification or when a known durable deadline becomes due.
 * @param {Effect.Effect<Option.Option<string>, E>} reconcile - Runs due work
 * and returns the first future UTC deadline.
 * @return {Effect.Effect<void, E>} A scoped, coalesced scheduler.
 */
const runWhenDue = <E>(
  reconcile: Effect.Effect<Option.Option<string>, E>,
): Effect.Effect<void, E> =>
  Effect.scoped(
    subscribeQueue(watchQueue).pipe(
      Effect.flatMap(
        (wake: Queue.Queue<void>): Effect.Effect<never, E> =>
          Effect.forever(
            reconcile.pipe(
              Effect.flatMap(
                (due: Option.Option<string>): Effect.Effect<void> =>
                  waitUntilDue(wake, due),
              ),
            ),
          ),
      ),
    ),
  );

export {
  changesFrom,
  publishJob,
  publishQueue,
  runWhenDue,
  watchJob,
  watchQueue,
};
