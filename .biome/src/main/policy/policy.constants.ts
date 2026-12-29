/** Shared diagnostic vocabulary used to derive the policy identifier type. */
const PolicyRuleId = {
  returnType: "policy/return-type",
  manualCheck: "policy/manual-nullish-check",
  runtimeTypeof: "policy/runtime-typeof",
  rawSql: "policy/raw-sql",
  explicit: "policy/explicit-type",
  magicLiteral: "policy/magic-literal",
  commentWidth: "policy/comment-width",
  assertion: "policy/type-assertion",
  nullable: "policy/nullable-return",
  any: "policy/no-any",
  nonNull: "policy/non-null-assertion",
  businessException: "policy/business-exception",
  tryCatch: "policy/try-catch",
  destructuring: "policy/no-destructuring",
  instanceOf: "policy/instanceof",
  tailwindClasses: "policy/tailwind-classes",
  floatingPromise: "policy/floating-promise",
  effectRuntime: "policy/effect-runtime-boundary",
  privateImport: "policy/private-import",
  tsdoc: "policy/tsdoc",
  suppression: "policy/suppression",
  literalUnion: "policy/literal-union",
  directAlias: "policy/direct-type-alias",
} as const;

/** Paths and declaration categories implementing the approved exceptions. */
const PolicyPath = {
  source: /\.tsx?$/,
  ignored:
    /(?:^|\/)(?:node_modules|\.git|\.next|dist|\.turbo|\.superpowers)\/|(?:^|\/)next-env\.d\.ts$/,
  test: /(?:^|\/)(?:tests|__tests__)\/|\.(?:test|spec)\.tsx?$/,
  business: /^packages\/(?:account|billing|generation)\/src\//,
  adapter: /\.(?:gateway|client|worker|main|route|action)\.tsx?$/,
  runtime:
    /(?:^|\/)(?:runtime|execution|entrypoints|bootstrap|scripts|smoke|load)\//,
  nextEntry:
    /(?:^|\/)(?:main|index|route|layout|page|proxy|instrumentation)\.tsx?$/,
  uiBridge: /^packages\/ui\/src\/(?:email|docs)\//,
  migration: /^packages\/infrastructure\/src\/database\/migration\//,
  declarations:
    /\.(?:constants|codes|tags|messages|keys|routes|limits|defaults|values|schema|table)\.tsx?$/,
  toolEntry: /^\.biome\/src\/main\/cli\/[^/]+\.main\.ts$/,
} as const;

/** Compiler and reporter defaults, independent of application configuration. */
const PolicySetting = {
  rootFolders: ["packages", "apps"],
  workspaceManifest: "package.json",
  compilerConfig: "tsconfig.json",
  projectConfig: "tsconfig.json",
  sourceExtensions: [".ts", ".tsx"],
  manifestExtension: ".json",
  jsonSourceKind: "json",
  relativePrefix: "./",
  wildcard: "*",
  rootExport: ".",
  sourceGlob: "*.ts",
  jsxGlob: "*.tsx",
  typesFolder: "types",
  maxDiagnostics: 40,
  tabWidth: 2,
  commentWidth: 80,
  firstPosition: 1,
  firstIndex: 0,
  secondIndex: 1,
  zero: 0,
  argvOffset: 2,
  empty: "",
  space: " ",
  colon: ":",
  countSeparator: ": ",
  newline: "\n",
  slash: "/",
  encoding: "utf8",
  baselineFile: "baseline.json",
  fingerprintAlgorithm: "sha256",
  fingerprintEncoding: "hex",
  compilerTypes: ["bun-types"],
  sourceListing: [
    "rg",
    "--files",
    "--hidden",
    "--no-require-git",
    "-g",
    "*.ts",
    "-g",
    "*.tsx",
  ],
  pipe: "pipe",
  inherit: "inherit",
  success: 0,
  failure: 1,
  configurationFailure: 2,
} as const;

/** Manifest property names read through TypeScript's JSON syntax tree. */
const ManifestKey = {
  name: "name",
  exports: "exports",
  compilerOptions: "compilerOptions",
  paths: "paths",
} as const;

/** Stable CLI arguments and errors used by the policy entry points. */
const PolicyCli = {
  root: "../../../..",
  baseline: "--baseline",
  json: "--json",
  write: "--write",
  unsafe: "--unsafe",
  configError: "Code policy configuration failed:",
  malformedJson: "Expected a valid JSON object:",
  unnamedWorkspace: "Workspace package has no name:",
  missingInput: "Policy input does not exist:",
  invalidInput: "Policy inputs must be TypeScript files or directories:",
  missingCompilerSource: "Compiler did not load policy input:",
  invalidCompilerConfig: "Invalid TypeScript configuration:",
  invalidSyntax: "Invalid TypeScript syntax:",
  emptyInput: "No TypeScript policy inputs were selected.",
  nativeBinary: "node_modules/.bin/biome",
  windows: "win32",
  executableSuffix: ".exe",
  checkEntry: ".biome/src/main/cli/check.main.ts",
  checkCommand: "check",
  noEnv: "--no-env-file",
  errorOnWarnings: "--error-on-warnings",
  cwdOption: "--cwd",
  omitted:
    "Additional diagnostics omitted; use bun --no-env-file .biome/src/main/cli/check.main.ts --json.",
  summary: "Code policy: ",
  filesSummary: " files, ",
  violationsSummary: " violations.",
} as const;

export { ManifestKey, PolicyCli, PolicyPath, PolicyRuleId, PolicySetting };
