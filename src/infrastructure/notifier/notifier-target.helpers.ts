import type { CallbacksConfig } from "@app/core/config/config.types";
import { isPublicAddress } from "@app/infrastructure/notifier/notifier-address.helpers";
import { CallbackUrlProtocol } from "@app/modules/jobs/job.constants";
import { Effect, Option } from "effect";

/**
 * Whether a callback URL is one the platform will deliver to.
 *
 * Two questions, and both have to be answered before the platform makes the
 * request: is the scheme one it speaks, and does the name resolve only to
 * addresses the internet routes to.
 *
 * Asked twice in the job's life -- once at admission so the caller learns their
 * URL is refused while they are still holding the connection, and once
 * immediately before each delivery because that is the check that actually
 * protects. A name that resolved publicly at admission can resolve to loopback
 * an hour later, and the first check alone would be a formality.
 */

/** Address family requested: both, so an AAAA cannot slip past an A check. */
const ResolveBoth = "any" as const;

/**
 * Reads the host out of a URL, when it has a usable one.
 *
 * Brackets are stripped, because `URL` keeps them around an IPv6 literal and
 * a resolver will not accept them.
 *
 * @param {string} url - Callback URL the caller supplied.
 * @returns {Option.Option<URL>} The parsed URL.
 */
const parseTarget = (url: string): Option.Option<URL> =>
  Option.fromNullable(URL.parse(url)).pipe(
    Option.filter((parsed: URL): boolean => parsed.hostname.length > 0),
  );

/**
 * Whether a URL's scheme is one this deployment allows.
 *
 * Plain HTTP is off unless an operator turns it on. A signed body over HTTP is
 * still readable by anything on the path, and a generation result says what a
 * user asked for.
 *
 * @param {URL} target - Parsed callback URL.
 * @param {CallbacksConfig} config - Delivery policy.
 * @returns {boolean} Whether the scheme is allowed.
 */
const hasAllowedScheme = (target: URL, config: CallbacksConfig): boolean =>
  target.protocol === CallbackUrlProtocol.https ||
  (config.allowInsecure && target.protocol === CallbackUrlProtocol.http);

/**
 * Whether every address a host resolves to is on the public internet.
 *
 * Every one, not the first. A name that answers with one public address and
 * one loopback address is the trick this exists to refuse, and checking only
 * the first would pass it half the time.
 *
 * A resolver failure reads as "not public". Refusing something that cannot be
 * resolved is a refusal; the opposite default would make every DNS hiccup an
 * opening.
 *
 * @param {string} host - Hostname or literal address.
 * @returns {Effect.Effect<boolean>} Whether it resolves publicly.
 */
const resolvesPublicly = (
  host: string,
  allowPrivate: boolean,
): Effect.Effect<boolean> =>
  allowPrivate ? Effect.succeed(true) : resolvesPubliclyStrict(host);

/**
 * Whether every address a host resolves to is on the public internet.
 *
 * @param {string} host - Hostname or literal address.
 * @returns {Effect.Effect<boolean>} Whether it resolves publicly.
 */
const resolvesPubliclyStrict = (host: string): Effect.Effect<boolean> =>
  Effect.tryPromise({
    catch: (): boolean => false,
    try: (): Promise<readonly { readonly address: string }[]> =>
      Bun.dns.lookup(host, { family: ResolveBoth }),
  }).pipe(
    Effect.map(
      (resolved: readonly { readonly address: string }[]): boolean =>
        resolved.length > 0 &&
        resolved.every((entry: { readonly address: string }): boolean =>
          isPublicAddress(entry.address),
        ),
    ),
    Effect.catchAll((): Effect.Effect<boolean> => Effect.succeed(false)),
  );

/**
 * Whether the platform may post to this URL.
 *
 * @param {string} url - Callback URL the caller supplied.
 * @param {CallbacksConfig} config - Delivery policy.
 * @returns {Effect.Effect<boolean>} Whether delivery is allowed.
 */
const isDeliverable = (
  url: string,
  config: CallbacksConfig,
): Effect.Effect<boolean> =>
  Option.match(parseTarget(url), {
    onNone: (): Effect.Effect<boolean> => Effect.succeed(false),
    onSome: (target: URL): Effect.Effect<boolean> =>
      hasAllowedScheme(target, config)
        ? resolvesPublicly(
            target.hostname.replace(/^\[|\]$/gu, ""),
            config.allowPrivateHosts,
          )
        : Effect.succeed(false),
  });

export {
  hasAllowedScheme,
  isDeliverable,
  parseTarget,
  resolvesPublicly,
  resolvesPubliclyStrict,
};
