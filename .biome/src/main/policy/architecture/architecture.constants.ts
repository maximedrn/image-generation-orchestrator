import { PolicyRuleId } from "#policy/main/policy/policy.constants";

const architectureMessages = {
  businessException: "Use typed Effect failures in business code.",
  tryCatch: "Use Effect or Result to handle failures instead of try blocks.",
  destructuring:
    "Access properties directly instead of destructuring bindings or assignments.",
  instanceOf:
    "Use Schema.is(Schema.instanceOf(Constructor)) for instance guards.",
  floatingPromise:
    "Await, return, or explicitly handle this Promise rejection.",
  effectRuntime:
    "Execute Effect programs only at runtime boundaries or in tests.",
  rawSql: "Use the query builder; raw SQL belongs in the migration engine.",
  privateImport:
    "Import another workspace through its declared public exports.",
} as const;

const architectureRule = {
  businessException: PolicyRuleId.businessException,
  tryCatch: PolicyRuleId.tryCatch,
  destructuring: PolicyRuleId.destructuring,
  instanceOf: PolicyRuleId.instanceOf,
  floatingPromise: PolicyRuleId.floatingPromise,
  effectRuntime: PolicyRuleId.effectRuntime,
  rawSql: PolicyRuleId.rawSql,
  privateImport: PolicyRuleId.privateImport,
} as const;

const architectureName = {
  require: "require",
  bind: "bind",
  defaultImport: "default",
  call: "()",
  runPrefix: "run",
  effect: "effect",
  effectSubmodule: "effect/Effect",
  effectNamespace: "Effect",
  thenMember: "then",
  catch: "catch",
  drizzle: "drizzle-orm",
  drizzleSubmodule: "drizzle-orm/",
  pg: "pg",
  postgres: "postgres",
  sql: "sql",
  text: "text",
  raw: "raw",
  unsafe: "unsafe",
  query: "query",
  execute: "execute",
  empty: "",
  parent: "..",
  current: ".",
  slash: "/",
  wildcard: "*",
  first: 0,
  last: -1,
  one: 1,
  two: 2,
} as const;

const trailingWildcardPattern: RegExp = /\*$/;

const sqlStatementPattern: RegExp =
  /^(?:select|insert|update|delete|with|create|alter|drop|truncate|merge|grant|revoke|begin|commit|rollback|explain|vacuum|analyze|call|do|copy|set|show|refresh|replace|pragma)\b/i;
const leadingSqlTriviaPattern: RegExp =
  /^(?:\s+|\/\*[\s\S]*?\*\/|--[^\r\n]*(?:\r?\n|$))*/;
const databaseDeclarationPattern: RegExp =
  /\/node_modules\/(?:[^/]+\/)*?(?:(?:@types\/)?pg|drizzle-orm)\//;
const effectDeclarationPattern: RegExp =
  /\/node_modules\/effect\/(?:dist\/(?:dts\/)?)?Effect\.(?:d\.)?[cm]?ts$/;
const drizzleSqlDeclarationPattern: RegExp =
  /\/node_modules\/drizzle-orm\/sql\/sql\.(?:d\.)?[cm]?ts$/;

export {
  architectureMessages,
  architectureName,
  architectureRule,
  databaseDeclarationPattern,
  drizzleSqlDeclarationPattern,
  effectDeclarationPattern,
  leadingSqlTriviaPattern,
  sqlStatementPattern,
  trailingWildcardPattern,
};
