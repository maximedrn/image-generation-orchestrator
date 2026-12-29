import {
  InfisicalEnvironment,
  InfisicalMessage,
  InfisicalMode,
  InfisicalRequest,
  VaultKey,
} from "@app/core/config/sources/infisical/vault.constants";
import {
  infisicalBootstrapSchema,
  secretSnapshotSchema,
} from "@app/core/config/sources/infisical/vault.schema";
import { ConfigError } from "@app/core/errors/error.types";
import { InfisicalSDK, type ListSecretsResponse } from "@infisical/sdk";
import { Effect, Schema } from "effect";

/** Read-only environment snapshot accepted at startup. */
type StartupEnvironment = Readonly<Record<string, string | undefined>>;

/**
 * Parses the machine identity and HTTPS origin without exposing invalid data.
 * @param {StartupEnvironment} env - Operator-supplied startup environment.
 * @return {typeof infisicalBootstrapSchema.Type} Validated bootstrap inputs.
 */
const readIdentity = (
  env: StartupEnvironment,
): typeof infisicalBootstrapSchema.Type =>
  Schema.decodeUnknownSync(infisicalBootstrapSchema)({
    clientId: env[InfisicalEnvironment.clientId],
    clientSecret: env[InfisicalEnvironment.clientSecret],
    environment: env[InfisicalEnvironment.environment],
    projectId: env[InfisicalEnvironment.projectId],
    siteUrl: env[InfisicalEnvironment.siteUrl],
  });

/**
 * Fetches one snapshot from the generation role.
 * @param {StartupEnvironment} environment - Local bootstrap inputs.
 * @return {Promise<StartupEnvironment>} Environment with the scoped keys.
 */
const loadVaultEnvironment = async (
  environment: StartupEnvironment,
): Promise<StartupEnvironment> => {
  const identity: typeof infisicalBootstrapSchema.Type =
    readIdentity(environment);
  const tlsVerification: string =
    environment[InfisicalEnvironment.tlsVerification] ??
    InfisicalRequest.tlsVerified;
  if (tlsVerification !== InfisicalRequest.tlsVerified)
    throw new Error(InfisicalMessage.failed);

  const client: InfisicalSDK = new InfisicalSDK({
    siteUrl: identity.siteUrl.origin,
  });
  await client.auth().universalAuth.login({
    clientId: identity.clientId,
    clientSecret: identity.clientSecret,
  });
  const response: ListSecretsResponse = await client.secrets().listSecrets({
    attachToProcessEnv: false,
    environment: identity.environment,
    expandSecretReferences: false,
    includeImports: false,
    projectId: identity.projectId,
    recursive: false,
    secretPath: InfisicalRequest.path,
    viewSecretValue: true,
  });
  const snapshot: typeof secretSnapshotSchema.Type =
    Schema.decodeUnknownSync(secretSnapshotSchema)(response);
  const managed: readonly string[] = Object.values(VaultKey);
  const selected: typeof snapshot.secrets = snapshot.secrets.filter(
    (entry: (typeof snapshot.secrets)[number]): boolean =>
      managed.includes(entry.secretKey),
  );
  const values: Map<string, string> = new Map(
    selected.map(
      (entry: (typeof selected)[number]): readonly [string, string] => [
        entry.secretKey,
        entry.secretValue,
      ],
    ),
  );
  if (values.size !== selected.length) throw new Error(InfisicalMessage.failed);
  if (!values.get(VaultKey.apiKey)?.trim())
    throw new Error(InfisicalMessage.missingApiKey);
  return {
    ...environment,
    [VaultKey.apiKey]: values.get(VaultKey.apiKey),
    [VaultKey.callbackSecret]: values.get(VaultKey.callbackSecret),
    [VaultKey.callbackUrl]: values.get(VaultKey.callbackUrl),
    [VaultKey.yaml]: values.get(VaultKey.yaml),
  };
};

/**
 * Resolves the selected credential source once per application startup.
 * @param {StartupEnvironment} environment - Environment before secret loading.
 * @return {Effect.Effect<StartupEnvironment, ConfigError>} Resolved inputs.
 */
const resolveStartupEnvironment = (
  environment: StartupEnvironment,
): Effect.Effect<StartupEnvironment, ConfigError> => {
  const mode: string =
    environment[InfisicalEnvironment.mode] ?? InfisicalMode.local;
  if (mode === InfisicalMode.local) return Effect.succeed(environment);
  if (mode !== InfisicalMode.vault)
    return Effect.fail(
      new ConfigError({ message: InfisicalMessage.invalidMode }),
    );
  return Effect.tryPromise({
    /**
     * Redacts HTTP, validation and TLS errors before logging.
     * @return {ConfigError} Safe operator-facing error.
     */
    catch: (): ConfigError =>
      new ConfigError({ message: InfisicalMessage.failed }),
    /**
     * Requests the selected scope as part of this startup effect.
     * @return {Promise<StartupEnvironment>} Validated startup inputs.
     */
    try: (): Promise<StartupEnvironment> => loadVaultEnvironment(environment),
  });
};

export { resolveStartupEnvironment };
