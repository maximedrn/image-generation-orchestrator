/** Hand-checked scope examples; these do not import production path rules. */
const ScopeFixture = {
  migration: "packages/infrastructure/src/database/migration/postgres/run.ts",
  ordinaryDatabase: "packages/infrastructure/src/database/transaction/check.ts",
  business: "packages/billing/src/checkout/checkout.usecase.ts",
  adapter: "packages/generation/src/providers/provider.gateway.ts",
  test: "packages/billing/src/tests/check.test.ts",
  jsxTest: "packages/ui/src/tests/check.test.tsx",
  constants: "packages/account/src/role/role.codes.ts",
  ordinary: "packages/account/src/role/role.policy.ts",
  uiOrdinary: "packages/ui/src/components/Plain.tsx",
  nativeEntry: "apps/web/src/app/api/read/route.ts",
  ignored: "apps/web/.next/types/routes.ts",
  configPrefix: "project-policy-config-",
  configFilename: "tsconfig.json",
  invalidConfig: '{ "compilerOptions": { "strict": "invalid" } }',
  validSource: 'export const Status = { ready: "ready" } as const;',
  sourceFilename: "fixture.constants.ts",
  generatedFilename: "apps/web/next-env.d.ts",
  ownedFileCount: 1,
  configError: "Invalid TypeScript configuration:",
  validConfig: '{ "compilerOptions": {} }',
  workspaceFolder: "packages/fixture",
  packageFilename: "package.json",
  exportManifest: `{
    "name": "@service/fixture",
    "exports": {
      "./*": "./src/*.ts",
      "./private/*": null,
      "./empty": [],
      "./conditional": { "types": "./types.d.ts", "default": "./src/public.ts" }
    }
  }`,
  publicNames: ["./*", "./conditional"],
  blockedNames: ["./private/*", "./empty"],
  firstIndex: 0,
  aliasRule: "policy/return-type",
  ambientFilename: "src/ambient.d.ts",
  ambientSource:
    'import type { Box } from "@fixture/global";\nexport type Output = Box<() => string>;',
  ambientOpen: 'declare module "@fixture/global" {\n',
  ambientClose: "\n}",
  aliasCases: [
    {
      directory: "packages/alpha",
      source: "packages/alpha/src/read.types.ts",
      contract: "packages/alpha/src/contracts.types.ts",
      config: "packages/alpha/tsconfig.json",
      manifest: '{ "name": "@fixture/alpha" }',
      definition:
        "export type Box<T extends (...args: never[]) => unknown> = ReturnType<T>;",
    },
    {
      directory: "packages/beta",
      source: "packages/beta/src/read.types.ts",
      contract: "packages/beta/src/contracts.types.ts",
      config: "packages/beta/tsconfig.json",
      manifest: '{ "name": "@fixture/beta" }',
      definition:
        "export type Box<T extends (...args: never[]) => unknown> = string;",
    },
  ],
  aliasConfig: `{
    "compilerOptions": {
      "strict": true,
      "paths": { "@local/types": ["./src/contracts.types.ts"] }
    },
    "include": ["src/**/*.ts"]
  }`,
  aliasSource:
    'import type { Box } from "@local/types";\nexport type Output = Box<() => string>;',
  aliasExpected: ["packages/alpha/src/read.types.ts"],
} as const;

export { ScopeFixture };

/** Compiler fixture harness defaults, without application environment input. */
const HarnessSetting = {
  filename: "packages/account/src/probe.ts",
  jsxExtension: ".tsx",
  empty: "",
  firstPosition: 1,
  firstIndex: 0,
  secondIndex: 1,
} as const;

export { HarnessSetting };
