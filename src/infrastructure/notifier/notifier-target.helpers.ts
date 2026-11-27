import type { CallbacksConfig } from "@app/core/config/config.types";
import { isPublicAddress } from "@app/infrastructure/notifier/notifier-address.helpers";
import { CallbackUrlProtocol } from "@app/modules/jobs/job.constants";
import {
  Effect,
  Array as EffectArray,
  String as EffectString,
  Option,
} from "effect";

/** Address family requested: both, so an AAAA cannot slip past an A check. */
const ResolveBoth = "any" as const;

/** Address returned by the runtime resolver. */
interface ResolvedAddress {
  readonly address: string;
}

/**
 * Evaluates the scope of one address returned by DNS.
 * @param {string} address - Resolved address.
 * @return {boolean} Whether the policy permits the address.
 */
type AddressPredicate = (address: string) => boolean;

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
    Option.filter(
      (parsed: URL): boolean =>
        Boolean(parsed.hostname) &&
        !parsed.username &&
        !parsed.password &&
        !parsed.hash,
    ),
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
  (config.allowInsecure &&
    config.allowPrivateHosts &&
    target.protocol === CallbackUrlProtocol.http);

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
  resolvesTo(host, isPublicAddress);

/**
 * Verifies the address policy against every address returned by the resolver.
 * @param {string} host - Destination hostname or address literal.
 * @param {AddressPredicate} accept - Address policy.
 * @return {Effect.Effect<boolean>} Whether all addresses pass the policy.
 */
const resolvesTo = (
  host: string,
  accept: AddressPredicate,
): Effect.Effect<boolean> =>
  Effect.tryPromise({
    catch: (): boolean => false,
    /**
     * Resolves both address families for the same destination.
     * @return {Promise<readonly ResolvedAddress[]>} Resolved addresses.
     */
    try: (): Promise<readonly ResolvedAddress[]> =>
      Bun.dns.lookup(host, { family: ResolveBoth }),
  }).pipe(
    Effect.map(
      (resolved: readonly ResolvedAddress[]): boolean =>
        EffectArray.isNonEmptyReadonlyArray(resolved) &&
        resolved.map(addressOf).every(accept),
    ),
    Effect.catchAll((): Effect.Effect<boolean> => Effect.succeed(false)),
  );

/**
 * Extracts the address for the selected destination policy.
 * @param {ResolvedAddress} entry - A result returned by the resolver.
 * @return {string} The address to inspect.
 */
const addressOf = (entry: ResolvedAddress): string => entry.address;

/**
 * Checks the address scope for a registered callback destination.
 * @param {URL} target - Parsed and registered callback destination.
 * @param {CallbacksConfig} config - Delivery policy.
 * @return {Effect.Effect<boolean>} Whether the addresses can be used.
 */
const allowsAddress = (
  target: URL,
  config: CallbacksConfig,
): Effect.Effect<boolean> => {
  const host: string = EffectString.replace(
    /^\[|\]$/gu,
    EffectString.empty,
  )(target.hostname);
  return target.protocol === CallbackUrlProtocol.http
    ? resolvesTo(host, isPrivateAddress)
    : resolvesPublicly(host, config.allowPrivateHosts);
};

/**
 * Matches a resolved address outside publicly routable ranges.
 * @param {string} address - Address returned by the resolver.
 * @return {boolean} Whether the address is private or local.
 */
const isPrivateAddress = (address: string): boolean =>
  !isPublicAddress(address);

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
      config.allowedUrls.includes(url) && hasAllowedScheme(target, config)
        ? allowsAddress(target, config)
        : Effect.succeed(false),
  });

export {
  hasAllowedScheme,
  isDeliverable,
  parseTarget,
  resolvesPublicly,
  resolvesPubliclyStrict,
};
