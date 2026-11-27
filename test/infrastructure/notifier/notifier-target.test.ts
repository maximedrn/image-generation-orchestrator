import { describe, expect, test } from "bun:test";
import type { CallbacksConfig } from "@app/core/config/config.types";
import {
  expandV6,
  isPublicAddress,
  isPublicV4,
  octet,
  toV4Number,
} from "@app/infrastructure/notifier/notifier-address.helpers";
import { isDeliverable } from "@app/infrastructure/notifier/notifier-target.helpers";
import { TestCallback } from "@test/fixtures/platform.fixture";
import { Effect, Option } from "effect";

/** Policy that refuses plain HTTP, which is what a deployment ships with. */
const Strict: CallbacksConfig = { ...TestCallback, allowInsecure: false };

/** Callback destinations used by the policy fixtures. */
const Target = {
  internal: [
    "https://127.0.0.1/hook",
    "https://169.254.169.254/hook",
    "https://10.0.0.1/hook",
    "https://[::1]/hook",
  ],
  invalid: [
    "not a url",
    "file:///tmp/callback",
    "https://example.test/hook#fragment",
    "https://fixture:fixture@example.test/hook",
  ],
  privateHttp: "http://127.0.0.1/hook",
  privateHttps: "https://127.0.0.1/hook",
  publicHttp: "http://93.184.216.34/hook",
  publicHttps: "https://93.184.216.34/hook",
  unregistered: "https://93.184.216.34/unregistered",
  unresolved: "https://this-name-does-not-resolve.invalid/hook",
} as const;

/**
 * Asks whether the platform would deliver to a URL.
 *
 * @param {string} url - Candidate callback URL.
 * @param {CallbacksConfig} config - Delivery policy.
 * @returns {Promise<boolean>} Whether it is allowed.
 */
const deliverable = (
  url: string,
  config: CallbacksConfig = Strict,
): Promise<boolean> => Effect.runPromise(isDeliverable(url, config));

/**
 * Addresses a caller must not be able to aim the platform at.
 *
 * The platform makes this request itself, from inside its own network. Every
 * one of these is somewhere only it can reach.
 */
const Internal: readonly string[] = [
  "127.0.0.1",
  "127.1.2.3",
  "0.0.0.0",
  "10.0.0.5",
  "172.16.0.1",
  "172.31.255.255",
  "192.168.1.1",
  // The cloud metadata endpoint, which is the whole reason this guard exists.
  "169.254.169.254",
  "100.64.0.1",
  "224.0.0.1",
  "255.255.255.255",
  "198.18.0.1",
  "::1",
  "::",
  "fe80::1",
  "fc00::1",
  "fd12:3456::1",
  "ff02::1",
];

/** Addresses that are genuinely on the public internet. */
const Public: readonly string[] = [
  "8.8.8.8",
  "1.1.1.1",
  "93.184.216.34",
  // Just outside the private blocks, which is where an off-by-one would show.
  "172.32.0.1",
  "172.15.255.255",
  "100.63.255.255",
  "2606:4700:10::6814:179a",
];

describe("which addresses count as reachable by the public internet", (): void => {
  test("refuses every internal and special address", (): void => {
    for (const address of Internal) {
      expect(isPublicAddress(address)).toBe(false);
    }
  });

  test("accepts addresses that really are public", (): void => {
    // The guard has to refuse the dangerous, not everything.
    for (const address of Public) {
      expect(isPublicAddress(address)).toBe(true);
    }
  });

  test("sees through an IPv4 address wearing an IPv6 costume", (): void => {
    // `::ffff:169.254.169.254` and `::ffff:a9fe:a9fe` are the same address
    // written two ways. A check that understood only one of them would be
    // bypassed by the other, which is the entire trick.
    for (const address of [
      "::ffff:127.0.0.1",
      "::ffff:169.254.169.254",
      "::ffff:7f00:1",
      "0:0:0:0:0:ffff:127.0.0.1",
      "::ffff:a9fe:a9fe",
    ]) {
      expect(isPublicAddress(address)).toBe(false);
    }
  });

  test("refuses the transition ranges that embed IPv4 too", (): void => {
    expect(isPublicAddress("64:ff9b::7f00:1")).toBe(false);
    expect(isPublicAddress("2002:7f00:1::1")).toBe(false);
    expect(isPublicAddress("2001:db8::1")).toBe(false);
  });

  test("refuses anything it cannot parse", (): void => {
    // A refusal on something malformed is a refusal. The opposite default
    // would make every gap in the parser an opening.
    for (const address of [
      "garbage",
      "1.2.3",
      "1.2.3.4.5",
      "999.1.1.1",
      "1.2.3.04x",
      "",
      ":::1",
      "fe80::1::2",
      "12345::1",
    ]) {
      expect(isPublicAddress(address)).toBe(false);
    }
  });

  test("does not let a trailing-garbage octet through", (): void => {
    // `Number.parseInt("1abc")` is 1. An octet parser that ignored its own
    // trailing garbage would accept two spellings of one address.
    expect(Option.isNone(octet("1abc"))).toBe(true);
    expect(Option.isNone(octet(""))).toBe(true);
    expect(Option.isNone(octet("256"))).toBe(true);
    expect(Option.isSome(octet("255"))).toBe(true);
  });

  test("folds a dotted quad to the number the CIDR maths uses", (): void => {
    expect(Option.getOrNull(toV4Number("0.0.0.0"))).toBe(0);
    expect(Option.getOrNull(toV4Number("255.255.255.255"))).toBe(4_294_967_295);
    expect(Option.isNone(toV4Number("1.2.3"))).toBe(true);
  });

  test("expands a compressed IPv6 address to its eight hextets", (): void => {
    expect(Option.getOrNull(expandV6("::1"))).toEqual([0, 0, 0, 0, 0, 0, 0, 1]);
    expect(Option.getOrNull(expandV6("fe80::1"))).toEqual([
      0xfe_80, 0, 0, 0, 0, 0, 0, 1,
    ]);
    expect(Option.isNone(expandV6("1:2:3:4:5:6:7"))).toBe(true);
  });

  test("treats an unparseable IPv4 address as not public", (): void => {
    expect(isPublicV4("not-an-address")).toBe(false);
  });
});

describe("which callback URLs the platform will deliver to", (): void => {
  test("requires a registered callback destination", async (): Promise<void> => {
    expect(await deliverable(Target.unregistered)).toBe(false);
  });

  test("refuses a URL pointing at something only it can reach", async (): Promise<void> => {
    const urls: readonly string[] = Target.internal;
    for (const url of urls) {
      expect(await deliverable(url, { ...Strict, allowedUrls: [url] })).toBe(
        false,
      );
    }
  });

  test("refuses a name that does not resolve", async (): Promise<void> => {
    const url: string = Target.unresolved;
    expect(await deliverable(url, { ...Strict, allowedUrls: [url] })).toBe(
      false,
    );
  });

  test("accepts a public https address", async (): Promise<void> => {
    expect(await deliverable(Target.publicHttps)).toBe(true);
  });

  test("requires https on publicly routable endpoints", async (): Promise<void> => {
    const url: string = Target.publicHttp;
    const config: CallbacksConfig = { ...Strict, allowedUrls: [url] };
    expect(await deliverable(url, config)).toBe(false);
    expect(
      await deliverable(url, {
        ...config,
        allowInsecure: true,
        allowPrivateHosts: true,
      }),
    ).toBe(false);
  });

  test("allows a registered private http receiver when both flags are on", async (): Promise<void> => {
    const url: string = Target.privateHttp;
    const config: CallbacksConfig = {
      ...Strict,
      allowedUrls: [url],
      allowInsecure: true,
      allowPrivateHosts: true,
    };
    expect(await deliverable(url, config)).toBe(true);
    expect(await deliverable(Target.unregistered, config)).toBe(false);
  });

  test("refuses malformed or unsafe endpoint syntax", async (): Promise<void> => {
    const urls: readonly string[] = Target.invalid;
    for (const url of urls) {
      expect(await deliverable(url, { ...Strict, allowedUrls: [url] })).toBe(
        false,
      );
    }
  });

  test("reaches a private receiver only when an operator says so", async (): Promise<void> => {
    // The escape hatch a single-network deployment needs, and the reason it is
    // a setting rather than a default: with it off, the same address is
    // refused.
    const url: string = Target.privateHttps;
    const config: CallbacksConfig = { ...Strict, allowedUrls: [url] };
    expect(await deliverable(url, config)).toBe(false);
    expect(
      await deliverable(url, {
        ...config,
        allowPrivateHosts: true,
      }),
    ).toBe(true);
  });

  test("still refuses loopback when http is allowed", async (): Promise<void> => {
    // The two rules are independent. Letting an operator turn off TLS must not
    // quietly turn off the address check with it.
    const url: string = Target.privateHttp;
    expect(
      await deliverable(url, {
        ...Strict,
        allowedUrls: [url],
        allowInsecure: true,
      }),
    ).toBe(false);
  });
});
