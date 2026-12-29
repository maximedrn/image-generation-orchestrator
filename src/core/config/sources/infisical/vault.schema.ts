import { InfisicalRequest } from "@app/core/config/sources/infisical/vault.constants";
import { Schema } from "effect";

/** HTTPS origin without credentials, path or query. */
const originSchema = Schema.URL.pipe(
  Schema.filter(
    (url: URL): boolean =>
      url.protocol === InfisicalRequest.https &&
      url.pathname === InfisicalRequest.root &&
      !url.username &&
      !url.password &&
      !url.search &&
      !url.hash,
  ),
);

/** Inputs required to authenticate the machine identity. */
const infisicalBootstrapSchema = Schema.Struct({
  clientId: Schema.NonEmptyString,
  clientSecret: Schema.NonEmptyString,
  environment: Schema.NonEmptyString,
  projectId: Schema.NonEmptyString,
  siteUrl: originSchema,
});

/** Entries returned by the scoped secret listing. */
const secretSnapshotSchema = Schema.Struct({
  secrets: Schema.Array(
    Schema.Struct({
      secretKey: Schema.NonEmptyString,
      secretValue: Schema.String,
    }),
  ),
});

export { infisicalBootstrapSchema, secretSnapshotSchema };
