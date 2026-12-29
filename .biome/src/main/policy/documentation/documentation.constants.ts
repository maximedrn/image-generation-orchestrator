import { PolicyRuleId } from "#policy/main/policy/policy.constants";
import type { RuleId } from "#policy/main/policy/policy.types";

/** The maximum source width allowed for a real comment line. */
const commentColumns: number = 80;
/** The source width assigned to each tab character. */
const tabColumns: number = 2;
/** The empty text used while normalizing comment content. */
const emptyText: string = "";
/** The first source offset and collection index. */
const firstIndex: number = 0;
/** The next source offset and single item count. */
const nextIndex: number = 1;
/** The expected count for a single return documentation tag. */
const singleReturn: number = 1;
/** Source comment spellings, scanned only in compiler token gaps. */
const commentPattern: RegExp = /\/\/[^\r\n]*|\/\*[\s\S]*?\*\//g;
/** Comment line boundaries, including Windows source files. */
const newlinePattern: RegExp = /\r\n|\r|\n/g;
/** Leading comment decorations removed before reading documentation. */
const decorationPattern: RegExp = /^\s*(?:\/\*\*?|\/\/|\*)\s?/gm;
/** The source spelling that identifies a documentation comment. */
const docPrefix: string = "/**";
/** The source spelling of a horizontal tab. */
const tabCharacter: string = "\t";
/** Placeholder summaries do not describe a callable contract. */
const placeholderPattern: RegExp =
  /^(?:todo|fixme|xxx|tbd|placeholder|description|documentation|docs?|function|method|class|test|foo|bar)[.!\s]*$/i;
/** Alphabetic words used to reject empty or punctuation-only prose. */
const wordPattern: RegExp = /[A-Za-z]{2,}/g;
/** Documentation tag names and their content boundaries. */
const tagPattern: RegExp = /@([A-Za-z][A-Za-z0-9]*)\b/g;
/** Names allowed by parameter documentation, including nested names. */
const parameterNamePattern: RegExp =
  /^(?:\.\.\.)?(\{[^}]+\}|\[[^\]]+\]|[^\s]+)\s*(?:-\s*)?([\s\S]*)$/;
/** Suppression spellings recognized within actual source comments. */
const suppressionPattern: RegExp =
  /@ts-(ignore|nocheck|expect-error)\b([^\r\n]*)|\b(biome-ignore(?:-all|-start|-end)?)\b([^\r\n]*)/g;
/** Banned TypeScript directives remain banned with explanations. */
const bannedSuppressions: ReadonlyArray<string> = ["ignore", "nocheck"];
/** The parameter tag name required by the repository policy. */
const parameterTag: string = "param";
/** The singular return tag required by the repository policy. */
const returnTag: string = "return";
/** The plural return tag rejected by the repository policy. */
const pluralReturnTag: string = "returns";
/** The receiver parameter has no runtime argument to document. */
const receiverName: string = "this";
/** A const assertion marks a declaration of immutable data. */
const constName: string = "const";
/** Static worker assets must remain visible to the bundler's URL parser. */
const workerAssetNames = {
  url: "URL",
  workers: ["Worker", "SharedWorker"],
  meta: "meta",
  location: "url",
} as const;
/** Only relative module paths use the static worker asset exception. */
const workerAssetPathPattern: RegExp = /^\.\.?\//;
/** Next analyzes segment configuration only in its actual entry modules. */
const nextSegmentPathPattern: RegExp =
  /^apps\/[^/]+\/(?:src\/)?app\/(?:.*\/)?(?:route|page|layout)\.tsx?$/;
/** Direct scalar exports read statically by Next's segment analyzer. */
const nextSegmentValues: Readonly<Record<string, ReadonlyArray<string>>> = {
  runtime: ["nodejs", "edge"],
  dynamic: ["auto", "force-dynamic", "error", "force-static"],
};
/** The numeric segment budget is a direct statically analyzed export. */
const nextDurationName: string = "maxDuration";
/** Platform globals can come from compiler, Node, or Bun declarations. */
const platformGlobalPathPattern: RegExp =
  /\/node_modules\/(?:(?:typescript|@typescript\/typescript6)\/lib\/lib\.[^/]+\.d\.ts|(?:@types\/node|bun-types)\/[^\n]+\.d\.ts)$/;
/** Allowed framework directive declarations. */
const directives: ReadonlyArray<string> = ["use client", "use server"];
/** Allowed test registration names, never assertion calls. */
const testRegistrations: ReadonlyArray<string> = ["test", "it", "describe"];
/** Test modifiers retain the registration description position. */
const testModifiers: ReadonlyArray<string> = [
  "only",
  "skip",
  "todo",
  "each",
  "skipIf",
  "todoIf",
  "if",
];
/** CSS object type names identify presentation declarations. */
const cssTypePattern: RegExp =
  /\b(?:CSSProperties|CSSObject|CSSInterpolation|SystemStyleObject|SxProps)\b/;
/** CSS string builders identify presentation arguments. */
const cssHelpers: ReadonlyArray<string> = [
  "css",
  "clsx",
  "cn",
  "cva",
  "twMerge",
];
/** Schema packages with explicit declaration construction APIs. */
const schemaModulePattern: RegExp =
  /^(?:zod(?:\/.*)?|@effect\/schema(?:\/.*)?|effect\/Schema)$/;
/** Schema namespaces imported from the general Effect entry point. */
const effectSchemaNames: ReadonlyArray<string> = ["Schema"];
/** Runtime schema operations do not declare literal schemas. */
const runtimeSchemaPattern: RegExp =
  /^(?:parse|safeParse|parseAsync|safeParseAsync|decode.*|encode.*|validate.*|is|isSchema|isSchemaError|asserts|make|toStandard.*|mapFromDriverValue|mapToDriverValue)$/;
/** The root Drizzle module exposes relations and runtime query helpers. */
const drizzleModule: string = "drizzle-orm";
/** Only dialect schema modules can supply column and table builders. */
const drizzleCorePattern: RegExp =
  /^drizzle-orm\/(?:pg-core|mysql-core|sqlite-core)(?:\/.*)?$/;
/** SQL fragments may import the root builder or its dedicated module. */
const drizzleSqlPattern: RegExp = /^drizzle-orm(?:\/sql(?:\/.*)?)?$/;
/** Explicit relation declarations are the schema builders at the root. */
const drizzleRelationBuilders: ReadonlyArray<string> = [
  "defineRelations",
  "defineRelationsPart",
  "relations",
];
/** Installed dialect column, constraint, schema, table, and view builders. */
const drizzleDeclarationBuilders: ReadonlyArray<string> = [
  "bigint",
  "bigserial",
  "binary",
  "bit",
  "blob",
  "boolean",
  "bytea",
  "char",
  "check",
  "cidr",
  "customType",
  "date",
  "datetime",
  "decimal",
  "double",
  "doublePrecision",
  "float",
  "foreignKey",
  "geometry",
  "halfvec",
  "index",
  "inet",
  "int",
  "integer",
  "interval",
  "json",
  "jsonb",
  "line",
  "longblob",
  "longtext",
  "macaddr",
  "macaddr8",
  "mediumblob",
  "mediumint",
  "mediumtext",
  "mysqlDatabase",
  "mysqlEnum",
  "mysqlSchema",
  "mysqlTable",
  "mysqlTableCreator",
  "mysqlView",
  "numeric",
  "pgEnum",
  "pgMaterializedView",
  "pgPolicy",
  "pgRole",
  "pgSchema",
  "pgSequence",
  "pgTable",
  "pgTableCreator",
  "pgView",
  "point",
  "primaryKey",
  "real",
  "serial",
  "smallint",
  "smallserial",
  "sparsevec",
  "sqliteTable",
  "sqliteTableCreator",
  "sqliteView",
  "text",
  "time",
  "timestamp",
  "tinyblob",
  "tinyint",
  "tinytext",
  "unique",
  "uniqueIndex",
  "uuid",
  "varbinary",
  "varchar",
  "vector",
  "view",
  "year",
];
/** The SQL builder declares fragments only in approved file profiles. */
const sqlName: string = "sql";
/** The general Effect package requires a specific schema import. */
const effectModule: string = "effect";
/** The source spelling used for CommonJS module imports. */
const requireName: string = "require";
/** The comment rule identifier passed to the shared diagnostic contract. */
const commentWidthRule: RuleId = PolicyRuleId.commentWidth;
/** The suppression rule identifier used for invalid real directives. */
const suppressionRule: RuleId = PolicyRuleId.suppression;
/** The documentation identifier used for invalid callable contracts. */
const documentationRule: RuleId = PolicyRuleId.tsdoc;
/** The extraction identifier used for inline runtime values. */
const magicLiteralRule: RuleId = PolicyRuleId.magicLiteral;
/** The directive tail capture in the suppression expression. */
const directiveTailCapture: number = 2;
/** The Biome directive tail capture in the suppression expression. */
const biomeTailCapture: number = 4;
/** The prose capture following a parameter name. */
const parameterProseCapture: number = 2;
/** The punctuation separating a directive from its explanation. */
const explanationSeparator: string = ":";
/** The approved TypeScript directive requiring an explanation. */
const expectErrorDirective: string = "expect-error";
/** The opening character of a typed documentation tag. */
const openingTypeBrace: string = "{";
/** The closing character of a typed documentation tag. */
const closingTypeBrace: string = "}";
/** The separator between an optional parameter name and its default. */
const parameterDefaultSeparator: string = "=";
/** Messages are stable explanations, separate from source decisions. */
const widthMessage: string = "Comment source lines must fit in 80 columns.";
/** The suppression message explains the unconditional directive ban. */
const bannedMessage: string = "@ts-ignore and @ts-nocheck are forbidden.";
/** The suppression message explains the required justification. */
const explanationMessage: string =
  "Suppression directives require a nonempty explanation.";
/** The documentation message describes the required callable contract. */
const documentationMessage: string =
  "Add owned English TSDoc with typed @param names and one typed @return.";
/** The literal message explains the extraction needed at runtime. */
const literalMessage: string =
  "Extract runtime string and number values into named declarations.";

export {
  bannedMessage,
  bannedSuppressions,
  biomeTailCapture,
  closingTypeBrace,
  commentColumns,
  commentPattern,
  commentWidthRule,
  constName,
  cssHelpers,
  cssTypePattern,
  decorationPattern,
  directives,
  directiveTailCapture,
  docPrefix,
  documentationMessage,
  documentationRule,
  drizzleCorePattern,
  drizzleDeclarationBuilders,
  drizzleModule,
  drizzleRelationBuilders,
  drizzleSqlPattern,
  effectModule,
  effectSchemaNames,
  emptyText,
  expectErrorDirective,
  explanationMessage,
  explanationSeparator,
  firstIndex,
  literalMessage,
  magicLiteralRule,
  newlinePattern,
  nextDurationName,
  nextIndex,
  nextSegmentPathPattern,
  nextSegmentValues,
  openingTypeBrace,
  parameterDefaultSeparator,
  parameterNamePattern,
  parameterProseCapture,
  parameterTag,
  placeholderPattern,
  platformGlobalPathPattern,
  pluralReturnTag,
  receiverName,
  requireName,
  returnTag,
  runtimeSchemaPattern,
  schemaModulePattern,
  singleReturn,
  sqlName,
  suppressionPattern,
  suppressionRule,
  tabCharacter,
  tabColumns,
  tagPattern,
  testModifiers,
  testRegistrations,
  widthMessage,
  wordPattern,
  workerAssetNames,
  workerAssetPathPattern,
};
