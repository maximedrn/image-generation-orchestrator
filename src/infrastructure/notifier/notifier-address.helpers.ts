import { Option } from "effect";

/**
 * Which addresses the platform is willing to be pointed at.
 *
 * The platform issues the callback request itself, from inside whatever network
 * it runs in. A caller who chooses the address chooses what the platform
 * reaches, so an unrestricted one turns "tell me when my image is done" into
 * "make this request to 169.254.169.254 for me". The body never comes back to
 * the caller, but a blind request is still a probe: status and timing
 * distinguish an open internal port from a closed one.
 *
 * Every address a name resolves to is checked, not just the first. A name that
 * answers with one public and one loopback address is exactly the trick this
 * exists to refuse.
 */

/** Shape of an IPv4 address. */
const V4 = {
  maxOctet: 255,
  parts: 4,
  separator: ".",
  /** Addresses in the whole space, used to size a prefix. */
  space: 2 ** 32,
} as const;

/** Shape of an IPv6 address. */
const V6 = {
  compression: "::",
  hextets: 8,
  maxHextet: 0xff_ff,
  radix: 16,
  separator: ":",
} as const;

/**
 * IPv4 blocks the public internet does not route to.
 *
 * Written as CIDR text so each one can be checked against its RFC by reading,
 * rather than by trusting an arithmetic constant.
 */
const PrivateV4Cidrs: readonly string[] = [
  "0.0.0.0/8", // this network
  "10.0.0.0/8", // private
  "100.64.0.0/10", // carrier-grade NAT
  "127.0.0.0/8", // loopback
  "169.254.0.0/16", // link-local, which is where cloud metadata lives
  "172.16.0.0/12", // private
  "192.0.0.0/24", // IETF protocol assignments
  "192.0.2.0/24", // documentation
  "192.88.99.0/24", // former 6to4 relay anycast
  "192.168.0.0/16", // private
  "198.18.0.0/15", // benchmarking
  "198.51.100.0/24", // documentation
  "203.0.113.0/24", // documentation
  "224.0.0.0/4", // multicast
  "240.0.0.0/4", // reserved, and the broadcast address with it
];

/**
 * Reads one dotted-quad octet, rejecting anything that is not one.
 *
 * `Number` rather than `parseInt`, deliberately: `parseInt("1abc")` is 1, and
 * an octet that ignores its own trailing garbage is an octet an attacker can
 * write two ways.
 *
 * @param {string} part - Candidate octet.
 * @returns {Option.Option<number>} The value, when it is one.
 */
const octet = (part: string): Option.Option<number> => {
  const value: number = Number(part);
  return part.length > 0 &&
    Number.isInteger(value) &&
    value >= 0 &&
    value <= V4.maxOctet
    ? Option.some(value)
    : Option.none();
};

/**
 * Folds a dotted-quad address into its 32-bit value.
 *
 * @param {string} address - Candidate IPv4 address.
 * @returns {Option.Option<number>} The value, when it parses.
 */
const toV4Number = (address: string): Option.Option<number> => {
  const parts: readonly string[] = address.split(V4.separator);
  if (parts.length !== V4.parts) return Option.none();
  return parts.reduce(
    (carried: Option.Option<number>, part: string): Option.Option<number> =>
      Option.flatMap(
        carried,
        (accumulated: number): Option.Option<number> =>
          Option.map(
            octet(part),
            (value: number): number => accumulated * (V4.maxOctet + 1) + value,
          ),
      ),
    Option.some(0),
  );
};

/**
 * Whether a 32-bit address falls inside a CIDR block.
 *
 * @param {number} value - Address as a 32-bit number.
 * @param {string} cidr - Block in `network/prefix` form.
 * @returns {boolean} Whether it is inside.
 */
const withinCidr = (value: number, cidr: string): boolean => {
  const [network, prefix] = cidr.split("/");
  return Option.match(toV4Number(network ?? ""), {
    onNone: (): boolean => false,
    onSome: (base: number): boolean =>
      value >= base && value < base + V4.space / 2 ** Number(prefix),
  });
};

/**
 * Whether an IPv4 address is one the internet routes to.
 *
 * Unparseable reads as not public. A refusal on something malformed is a
 * refusal; the opposite default would make every parser gap an opening.
 *
 * @param {string} address - Candidate IPv4 address.
 * @returns {boolean} Whether it is public.
 */
const isPublicV4 = (address: string): boolean =>
  Option.match(toV4Number(address), {
    onNone: (): boolean => false,
    onSome: (value: number): boolean =>
      !PrivateV4Cidrs.some((cidr: string): boolean => withinCidr(value, cidr)),
  });

/** A hextet is one to four hexadecimal digits and nothing else. */
const HextetPattern: RegExp = /^[0-9a-f]{1,4}$/iu;

/**
 * IPv6 prefixes the public internet does not route to, as inclusive ranges on
 * the first hextet.
 *
 * Ranges rather than bit masks: `fc00::/7` is every address whose first hextet
 * is between `fc00` and `fdff`, and saying so is easier to check against the
 * RFC than a mask is.
 */
const PrivateV6FirstHextets: readonly (readonly [number, number])[] = [
  [0xfc_00, 0xfd_ff], // unique local, fc00::/7
  [0xfe_80, 0xfe_bf], // link-local, fe80::/10
  [0xff_00, 0xff_ff], // multicast, ff00::/8
];

/**
 * Reads one hexadecimal group of an IPv6 address.
 *
 * @param {string} group - Candidate hextet.
 * @returns {Option.Option<number>} The value, when it is one.
 */
const hextet = (group: string): Option.Option<number> => {
  const value: number = Number.parseInt(group, V6.radix);
  return HextetPattern.test(group) && value <= V6.maxHextet
    ? Option.some(value)
    : Option.none();
};

/**
 * Rewrites a trailing dotted quad as the two hextets it stands for.
 *
 * `::ffff:127.0.0.1` and `::ffff:7f00:1` are the same address written two ways,
 * and a check that understood only one of them would be bypassed by the other.
 *
 * @param {string} address - Candidate IPv6 address.
 * @returns {Option.Option<string>} The address in hexadecimal groups only.
 */
const foldEmbeddedV4 = (address: string): Option.Option<string> => {
  const cut: number = address.lastIndexOf(V6.separator);
  const tail: string = address.slice(cut + 1);
  if (!tail.includes(V4.separator)) return Option.some(address);
  return Option.map(toV4Number(tail), (value: number): string => {
    const high: number = Math.floor(value / (V6.maxHextet + 1));
    const low: number = value % (V6.maxHextet + 1);
    return `${address.slice(0, cut + 1)}${high.toString(V6.radix)}${V6.separator}${low.toString(V6.radix)}`;
  });
};

/**
 * Splits an address on `::` into the groups either side of it.
 *
 * @param {string} address - Address in hexadecimal groups.
 * @returns {Option.Option<readonly [readonly string[], readonly string[]]>} Head and tail.
 */
const halves = (
  address: string,
): Option.Option<readonly [readonly string[], readonly string[]]> => {
  const sides: readonly string[] = address.split(V6.compression);
  const groups = (side: string): readonly string[] =>
    side.length === 0 ? [] : side.split(V6.separator);
  if (sides.length === 1) {
    const only: readonly string[] = groups(sides[0] ?? "");
    return only.length === V6.hextets ? Option.some([only, []]) : Option.none();
  }
  return sides.length === 2
    ? Option.some([groups(sides[0] ?? ""), groups(sides[1] ?? "")])
    : Option.none();
};

/**
 * Expands an IPv6 address into its eight hextets.
 *
 * @param {string} address - Candidate IPv6 address.
 * @returns {Option.Option<readonly number[]>} The hextets, when it parses.
 */
const expandV6 = (address: string): Option.Option<readonly number[]> =>
  Option.flatMap(foldEmbeddedV4(address.toLowerCase()), (folded: string) =>
    Option.flatMap(halves(folded), ([head, tail]) => {
      const filled: number = V6.hextets - head.length - tail.length;
      if (filled < 0) return Option.none<readonly number[]>();
      const written: readonly string[] = [...head, ...tail];
      const values = written.map(hextet);
      return Option.all(values).pipe(
        Option.map((parsed: readonly number[]): readonly number[] => [
          ...parsed.slice(0, head.length),
          ...Array.from({ length: filled }, (): number => 0),
          ...parsed.slice(head.length),
        ]),
      );
    }),
  );

/**
 * Whether expanded hextets name an address the internet routes to.
 *
 * @param {readonly number[]} hextets - Eight expanded hextets.
 * @returns {boolean} Whether it is public.
 */
const isPublicHextets = (hextets: readonly number[]): boolean => {
  const [first = 0, second = 0] = hextets;
  const mapped: boolean =
    hextets.slice(0, 5).every((value: number): boolean => value === 0) &&
    hextets[5] === V6.maxHextet;
  if (mapped) {
    // An IPv4 address wearing an IPv6 costume. Judged by the IPv4 rules, or
    // `::ffff:169.254.169.254` would walk straight past them.
    const value: number =
      (hextets[6] ?? 0) * (V6.maxHextet + 1) + (hextets[7] ?? 0);
    return !PrivateV4Cidrs.some((cidr: string): boolean =>
      withinCidr(value, cidr),
    );
  }
  return !(
    (
      hextets.every((value: number): boolean => value === 0) || // unspecified
      (hextets.slice(0, 7).every((value: number): boolean => value === 0) &&
        hextets[7] === 1) || // loopback
      PrivateV6FirstHextets.some(
        ([low, high]: readonly [number, number]): boolean =>
          first >= low && first <= high,
      ) ||
      (first === 0x20_01 && second === 0x0d_b8) || // documentation
      (first === 0x00_64 && second === 0xff_9b) || // NAT64, which embeds IPv4
      first === 0x20_02
    ) // 6to4, which embeds IPv4
  );
};

/**
 * Whether one resolved address is on the public internet.
 *
 * @param {string} address - Address as the resolver returned it.
 * @returns {boolean} Whether it is public.
 */
const isPublicAddress = (address: string): boolean =>
  address.includes(V6.separator)
    ? Option.match(expandV6(address), {
        onNone: (): boolean => false,
        onSome: isPublicHextets,
      })
    : isPublicV4(address);

export {
  expandV6,
  isPublicAddress,
  isPublicHextets,
  isPublicV4,
  octet,
  PrivateV4Cidrs,
  toV4Number,
  V4,
  V6,
  withinCidr,
};
