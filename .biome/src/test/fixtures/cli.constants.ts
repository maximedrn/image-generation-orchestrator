/** Independent source examples for real executable policy and Biome checks. */
const CliFixture = {
  allowed: 'export const Palette = { primary: "red" } as const;\n',
  forbidden: "declare const value: unknown;\nvoid (typeof value);\n",
  syntaxError: "export const broken = ;\n",
  returnType:
    "type Hidden = ReturnType<() => string>;\nexport type { Hidden };\n",
  nativeMessage: "lint/style/noRestrictedImports",
  nativeSource: 'import { Pool } from "pg";\nexport { Pool };\n',
  returnTypeRule: "policy/return-type",
  literalUnion: 'type Mode = "image" | "video";\nexport type { Mode };\n',
  literalUnionRule: "policy/literal-union",
  directAlias: "type Renamed = Date;\nexport type { Renamed };\n",
  directAliasRule: "policy/direct-type-alias",
  instanceCheck:
    "declare const value: unknown;\nvoid (value instanceof Error);\n",
  instanceCheckRule: "policy/instanceof",
  schemaCheck:
    'import { Schema } from "effect";\ndeclare const value: unknown;\nvoid Schema.is(Schema.instanceOf(Error))(value);\n',
  groupedClasses: '<div className="flex gap-2" />;\n',
  groupedHelperClasses:
    'import { cn } from "@service/ui";\n<div className={cn("flex gap-2")} />;\n',
  classRule: "policy/tailwind-classes",
  composedClasses:
    'import { cn } from "@service/ui";\n<div className={cn("flex", "gap-2")} />;\n',
  jsxName: "probe.tsx",
  derivedUnion:
    'const Mode = { image: "image", video: "video" } as const;\ntype Mode = (typeof Mode)[keyof typeof Mode];\nexport { Mode };\n',
  expectedRule: "policy/runtime-typeof",
  declarationName: "palette.constants.ts",
  forbiddenName: "runtime.policy.ts",
  brokenName: "broken.policy.ts",
  biomePath: "packages/account/src/policy-conformance.ts",
  prefix: "project-policy-",
  nativePath: "policy-fixture.ts",
  nativeConfig: "biome.json",
  nativePolicy: ".biome/biome.policy.json",
  nativeIgnore: ".gitignore",
  nativeBinary: "node_modules/.bin/biome",
  windows: "win32",
  exe: ".exe",
  command: "check",
  noFormatter: "--formatter-enabled=false",
  noAssist: "--assist-enabled=false",
  noEnv: "--no-env-file",
  entry: ".biome/src/main/cli/check.main.ts",
  json: "--json",
  pipe: "pipe",
  success: 0,
  violation: 1,
  invalid: 2,
  empty: "",
} as const;

export { CliFixture };
