import { ConfigEnvironment } from "@app/core/config/config.constants";

/** Read-only settings needed to open one Infisical session at startup. */
const InfisicalEnvironment = {
  clientId: "INFISICAL_CLIENT_ID",
  clientSecret: "INFISICAL_CLIENT_SECRET",
  environment: "INFISICAL_ENVIRONMENT",
  mode: "SECRETS_MODE",
  projectId: "INFISICAL_PROJECT_ID",
  siteUrl: "INFISICAL_SITE_URL",
  tlsVerification: "NODE_TLS_REJECT_UNAUTHORIZED",
} as const;

/** Supported startup credential sources. */
const InfisicalMode = {
  local: "local",
  vault: "infisical",
} as const;

/** Scope and transport policy for Infisical requests. */
const InfisicalRequest = {
  https: "https:",
  path: "/services/generation",
  root: "/",
  tlsVerified: "1",
} as const;

/** Safe operator-facing errors for vault startup. */
const InfisicalMessage = {
  failed: "Unable to load generation secrets from Infisical",
  invalidMode: "SECRETS_MODE must be local or infisical",
  missingApiKey: "Infisical did not supply PLATFORM_API_KEY",
} as const;

/** Generation settings that the Infisical scope can supply. */
const VaultKey = {
  apiKey: ConfigEnvironment.apiKey,
  callbackSecret: ConfigEnvironment.callbackSecret,
  callbackUrl: ConfigEnvironment.callbackUrl,
  yaml: "PLATFORM_CONFIG_YAML",
} as const;

export {
  InfisicalEnvironment,
  InfisicalMessage,
  InfisicalMode,
  InfisicalRequest,
  VaultKey,
};
