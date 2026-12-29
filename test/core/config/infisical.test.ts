import {
  afterEach,
  describe,
  expect,
  type Mock,
  mock,
  spyOn,
  test,
} from "bun:test";
import { ConfigEnvironment } from "@app/core/config/config.constants";
import { loadStartupConfig } from "@app/core/config/config.service";
import type { PlatformConfig } from "@app/core/config/config.types";
import {
  InfisicalEnvironment,
  InfisicalMessage,
  InfisicalMode,
  InfisicalRequest,
  VaultKey,
} from "@app/core/config/sources/infisical/vault.constants";
import { resolveStartupEnvironment } from "@app/core/config/sources/infisical/vault.gateway";
import type { ConfigError } from "@app/core/errors/error.types";
import { BunFileSystem } from "@effect/platform-bun";
import { TestConfigExample } from "@test/fixtures/test.constants";
import { Effect, Either } from "effect";

/** Call records of the mocked startup transport. */
type FetchTracker = Pick<Mock<typeof fetch>, "mock">;

/** Synthetic values used to verify vault configuration. */
const Fixture = {
  apiKey: "fake-vault-api-key",
  callback: "fake-signing-key-only-used-in-this-fixture",
  callbackUrl: "https://callbacks.example.test/generation",
  clientId: "fixture-identity",
  clientSecret: "fake-machine-secret",
  environment: "test",
  fetchName: "fetch",
  file: "unavailable-local-config.yaml",
  invalidMode: "unsupported",
  invalidSite: "https://vault.example.test/unsupported-path",
  listPath: "/api/v3/secrets/raw",
  localApiKey: "fake-local-api-key",
  projectId: "fixture-project",
  requestCount: 2,
  scopeIndex: 1,
  scopeParam: "secretPath",
  site: "https://vault.example.test",
  token: "fake-short-lived-token",
  unrelated: "UNRELATED_KEY",
  urlIndex: 0,
} as const;

/** Bootstrap environment for the fixture vault. */
const Environment = {
  [InfisicalEnvironment.clientId]: Fixture.clientId,
  [InfisicalEnvironment.clientSecret]: Fixture.clientSecret,
  [InfisicalEnvironment.environment]: Fixture.environment,
  [InfisicalEnvironment.mode]: InfisicalMode.vault,
  [InfisicalEnvironment.projectId]: Fixture.projectId,
  [InfisicalEnvironment.siteUrl]: Fixture.site,
  [ConfigEnvironment.apiKey]: Fixture.localApiKey,
} as const;

afterEach((): void => mock.restore());

describe("startup vault configuration", (): void => {
  test("keeps local credentials in local mode without contacting Infisical", async (): Promise<void> => {
    const fetchMock: FetchTracker = spyOn(globalThis, Fixture.fetchName);
    expect(
      await Effect.runPromise(
        resolveStartupEnvironment({
          ...Environment,
          [InfisicalEnvironment.mode]: InfisicalMode.local,
        }),
      ),
    ).toHaveProperty(VaultKey.apiKey, Fixture.localApiKey);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  test("loads the scoped credentials and optional YAML before startup", async (): Promise<void> => {
    const yaml: string = await Bun.file(TestConfigExample).text();
    const fetchMock: FetchTracker = spyOn(globalThis, Fixture.fetchName)
      .mockResolvedValueOnce(Response.json({ accessToken: Fixture.token }))
      .mockResolvedValueOnce(
        Response.json({
          secrets: [
            { secretKey: VaultKey.apiKey, secretValue: Fixture.apiKey },
            {
              secretKey: VaultKey.callbackSecret,
              secretValue: Fixture.callback,
            },
            {
              secretKey: VaultKey.callbackUrl,
              secretValue: Fixture.callbackUrl,
            },
            { secretKey: VaultKey.yaml, secretValue: yaml },
            { secretKey: Fixture.unrelated, secretValue: Fixture.clientSecret },
          ],
        }),
      );
    const config: PlatformConfig = await Effect.runPromise(
      loadStartupConfig({
        ...Environment,
        [ConfigEnvironment.configPath]: Fixture.file,
      }).pipe(Effect.provide(BunFileSystem.layer)),
    );
    expect(config.security.apiKey).toBe(Fixture.apiKey);
    expect(config.callbacks.secret).toBe(Fixture.callback);
    expect(config.callbacks.allowedUrls).toContain(Fixture.callbackUrl);
    expect(fetchMock).toHaveBeenCalledTimes(Fixture.requestCount);
    const call: URL = new URL(
      String(fetchMock.mock.calls[Fixture.scopeIndex]?.[Fixture.urlIndex]),
    );
    expect(call.pathname).toBe(Fixture.listPath);
    expect(call.searchParams.get(Fixture.scopeParam)).toBe(
      InfisicalRequest.path,
    );
  });

  test("rejects an invalid origin before transmitting credentials", async (): Promise<void> => {
    const fetchMock: FetchTracker = spyOn(globalThis, Fixture.fetchName);
    const outcome: Either.Either<
      Readonly<Record<string, string | undefined>>,
      ConfigError
    > = await Effect.runPromise(
      Effect.either(
        resolveStartupEnvironment({
          ...Environment,
          [InfisicalEnvironment.siteUrl]: Fixture.invalidSite,
        }),
      ),
    );
    expect(Either.isLeft(outcome)).toBe(true);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  test("rejects an unsupported credential source", async (): Promise<void> => {
    const outcome: Either.Either<
      Readonly<Record<string, string | undefined>>,
      ConfigError
    > = await Effect.runPromise(
      Effect.either(
        resolveStartupEnvironment({
          ...Environment,
          [InfisicalEnvironment.mode]: Fixture.invalidMode,
        }),
      ),
    );
    expect(Either.isLeft(outcome)).toBe(true);
    if (Either.isLeft(outcome))
      expect(outcome.left.message).toBe(InfisicalMessage.invalidMode);
  });

  test("rejects a missing vault key without reusing the local key", async (): Promise<void> => {
    const fetchMock: FetchTracker = spyOn(globalThis, Fixture.fetchName)
      .mockResolvedValueOnce(Response.json({ accessToken: Fixture.token }))
      .mockResolvedValueOnce(Response.json({ secrets: [] }));
    const outcome: Either.Either<
      Readonly<Record<string, string | undefined>>,
      ConfigError
    > = await Effect.runPromise(
      Effect.either(resolveStartupEnvironment(Environment)),
    );
    expect(Either.isLeft(outcome)).toBe(true);
    if (Either.isLeft(outcome))
      expect(outcome.left.message).toBe(InfisicalMessage.failed);
    expect(fetchMock).toHaveBeenCalledTimes(Fixture.requestCount);
  });
});
