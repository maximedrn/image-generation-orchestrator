import type { RuleId } from "#policy/main/policy/policy.types";
import type { SourceFixture } from "#policy/test/fixtures/analyze.utils";

/** An independently expected source position emitted by one rule. */
interface ExpectedDocumentationPosition {
  readonly file: string;
  readonly line: number;
  readonly column: number;
  readonly rule: RuleId;
}

/** A real source fixture with independently specified diagnostic lines. */
interface DocumentationLineAssertion {
  readonly mode: "lines";
  readonly fixture: SourceFixture;
  readonly rule: RuleId;
  readonly expected: ReadonlyArray<number>;
}

/** A real source fixture with independently specified diagnostic positions. */
interface DocumentationPositionAssertion {
  readonly mode: "positions";
  readonly fixture: SourceFixture;
  readonly rule: RuleId;
  readonly expected: ReadonlyArray<ExpectedDocumentationPosition>;
}

/** The two observable diagnostic projections used by these fixtures. */
type DocumentationAssertion =
  | DocumentationLineAssertion
  | DocumentationPositionAssertion;

/** A named regression retaining its original independently written oracle. */
interface DocumentationCase {
  readonly name: string;
  readonly assertions: ReadonlyArray<DocumentationAssertion>;
}

/** The assertion mode that compares independently expected source lines. */
const documentationLineMode: "lines" = "lines";
/** The registration title reads the descriptive name from each fixture. */
const documentationCasePattern: string = "$name";
/** Independent source snippets and literal expected results for real rules. */
const documentationCases: ReadonlyArray<DocumentationCase> = [
  {
    name: "keeps module import attributes distinct from runtime magic values",
    assertions: [
      {
        mode: "lines",
        fixture: {
          file: "packages/ui/src/ImportData.ts",
          source: `import data from "./messages.json" with { type: "json" };
consume("runtime magic");`,
        },
        rule: "policy/magic-literal",
        expected: [2],
      },
    ],
  },
  {
    name: "preserves only direct exported Next segment configuration literals",
    assertions: [
      {
        mode: "lines",
        fixture: {
          file: "apps/web/src/app/api/sample/route.ts",
          source: `export const runtime: "nodejs" = "nodejs";
export const dynamic: "force-dynamic" = "force-dynamic";
const local = "nodejs";
export const unrelated = "nodejs";
export const invalid = { runtime: "nodejs" };
export function read() { const runtime = "nodejs"; return runtime; }
export const maxDuration: number = 30;
const localDuration = 30;
export const otherDuration = 30;
const toString = "local value";
function local() { const constructor = "local value"; }`,
        },
        rule: "policy/magic-literal",
        expected: [3, 4, 5, 6, 8, 9, 10, 11],
      },
      {
        mode: "lines",
        fixture: {
          file: "packages/web/src/helpers/route.ts",
          source: `export const runtime = "nodejs";
export const dynamic = "force-dynamic";`,
        },
        rule: "policy/magic-literal",
        expected: [1, 2],
      },
    ],
  },
  {
    name: "keeps scalar const assertions subject to runtime literal extraction",
    assertions: [
      {
        mode: "lines",
        fixture: {
          source: `declare function send(value: unknown): void;
send("hidden magic" as const);
send(7 as const);
const frozen = { kind: "data", count: 1 } as const;
const view = <div title={"presentation" as const} />;
const wrappedObject = ({ kind: "data" }) as const;
const wrappedArray = (["data"]) as const;
send(("hidden magic") as const);`,
          file: "packages/ui/src/ConstData.tsx",
        },
        rule: "policy/magic-literal",
        expected: [2, 3, 8],
      },
    ],
  },
  {
    name: "preserves only genuine direct worker asset-import literals",
    assertions: [
      {
        mode: "lines",
        fixture: {
          source: `declare const options: WorkerOptions;
new Worker(new URL("./file.worker", import.meta.url), options);
new SharedWorker(new URL("./shared.worker", import.meta.url), options);
new URL("./unbound", import.meta.url);
new Worker(new URL("./asset", otherBase), options);
new Worker(new URL("./asset", import.meta.url), { name: "runtime name" });`,
        },
        rule: "policy/magic-literal",
        expected: [4, 5, 6],
      },
      {
        mode: "lines",
        fixture: {
          source: `export {};
class URL { constructor(value: string, base: unknown) {} }
class Worker { constructor(url: URL) {} }
new Worker(new URL("./shadow.worker", import.meta.url));`,
        },
        rule: "policy/magic-literal",
        expected: [4],
      },
    ],
  },
  {
    name: "matches documented destructuring names across whitespace",
    assertions: [
      {
        mode: "lines",
        fixture: {
          source: `/**
 * Reads the supplied content without changing its value.
 * @param {{ content: string }} { content } - The supplied text content.
 * @return {string} The original text content.
 */
const read = ({ content }: { content: string }): string => content;
/**
 * Reads the supplied content without changing its value.
 * @param {{ content: string }} wrong - A name absent from the contract.
 * @return {string} The original text content.
 */
const invalid = ({ content }: { content: string }): string => content;`,
        },
        rule: "policy/tsdoc",
        expected: [12],
      },
    ],
  },
  {
    name: "keeps documentation owned by a parenthesized callable type",
    assertions: [
      {
        mode: "lines",
        fixture: {
          source: `type Contract = {
  /**
   * Projects the supplied key into its normalized representation.
   * @param {string} key - The key to normalize.
   * @return {string} The normalized key.
   */
  callback:
    /**
     * Projects the supplied key into its normalized representation.
     * @param {string} key - The key to normalize.
     * @return {string} The normalized key.
     */
    ((key: string) => string);
};`,
        },
        rule: "policy/tsdoc",
        expected: [],
      },
    ],
  },
  {
    name: "preserves ambient module specifiers as dependency paths",
    assertions: [
      {
        mode: "lines",
        fixture: {
          source: `declare module "*.png" { const image: string; }
declare module "next-intl" { interface AppConfig {} }
const runtime = "extract this value";`,
        },
        rule: "policy/magic-literal",
        expected: [3],
      },
    ],
  },
  {
    name: "preserves conditional test descriptions and checks runtime values",
    assertions: [
      {
        mode: "lines",
        fixture: {
          source: `describe.skipIf(disabled)("database suite", () => {});
it.todoIf(disabled)("pending case", () => {});
const runtime = "extract this value";`,
          policy: { isTest: true },
        },
        rule: "policy/magic-literal",
        expected: [3],
      },
    ],
  },
  {
    name: "preserves SQL expression syntax in declared fragment builders",
    assertions: [
      {
        mode: "lines",
        fixture: {
          source: `import { sql } from "drizzle-orm";
const fragment = () => sql\`now()\`;
const dynamic = () => sql\`status = \${"ready"}\`;
const arbitrary = () => "extract this value";`,
          policy: { allowsLiterals: true },
        },
        rule: "policy/magic-literal",
        expected: [3, 4],
      },
    ],
  },
  {
    name: "checks width with indentation, inline text, CRLF, and TSDoc tags",
    assertions: [
      {
        mode: "lines",
        fixture: {
          source:
            "  // aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa\r\nconst value = 1; // bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb\r\n/**\r\n * @param {string} value - cccccccccccccccccccccccccccccccccccccccccccccccccccccccccccc\r\n */\r\nconst short = 1;",
        },
        rule: "policy/comment-width",
        expected: [1, 2, 4],
      },
    ],
  },
  {
    name: "counts Unicode code points and tabs at two columns",
    assertions: [
      {
        mode: "lines",
        fixture: {
          source:
            "// 😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀\n\t// xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx",
        },
        rule: "policy/comment-width",
        expected: [2],
      },
    ],
  },
  {
    name: "ignores comment spellings inside strings, regex, templates, and JSX",
    assertions: [
      {
        mode: "lines",
        fixture: {
          source: `const url = "https://example.test/xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx";
const expression = /https?:\\/\\/xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx/;
const template = \`// xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx\`;
const view = <div>// xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx</div>;
const nested = \`head \${value /* xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx */} tail\`;`,
          file: "packages/ui/src/Example.tsx",
        },
        rule: "policy/comment-width",
        expected: [5],
      },
    ],
  },
  {
    name: "bans ignore and nocheck even when explanations exist",
    assertions: [
      {
        mode: "lines",
        fixture: {
          source:
            "// @ts-ignore: third-party mismatch\n/* @ts-nocheck legacy file */\nconst value = 0;",
        },
        rule: "policy/suppression",
        expected: [1, 2],
      },
    ],
  },
  {
    name: "requires explanations for all expect-error and biome variants",
    assertions: [
      {
        mode: "lines",
        fixture: {
          source:
            "// @ts-expect-error\n// @ts-expect-error: The upstream declaration omits this overload.\n// biome-ignore lint/suspicious/noExplicitAny\n/* biome-ignore-all lint: */\n// biome-ignore-start lint/suspicious: Legacy generated shape.\n// biome-ignore-end lint/suspicious",
        },
        rule: "policy/suppression",
        expected: [1, 3, 4, 6],
      },
    ],
  },
  {
    name: "does not treat examples or JSX text as suppression comments",
    assertions: [
      {
        mode: "lines",
        fixture: {
          source:
            'const sample = "// @ts-ignore";\nconst template = `/* biome-ignore lint: */`;\nconst view = <p>// @ts-nocheck</p>;',
          file: "packages/ui/src/Example.tsx",
        },
        rule: "policy/suppression",
        expected: [],
      },
    ],
  },
  {
    name: "requires docs on named functions, classes, methods, and contracts",
    assertions: [
      {
        mode: "lines",
        fixture: {
          source:
            "function load(input: string): void {}\nclass Store { save(value: string): void {} }\ntype Reader = (key: string) => string;\ninterface Registry { read(key: string): string; }\nconst tools = { transform: (value: string): string => value };",
        },
        rule: "policy/tsdoc",
        expected: [1, 2, 2, 3, 4, 5],
      },
    ],
  },
  {
    name: "accepts complete typed singular parameter and return tags",
    assertions: [
      {
        mode: "lines",
        fixture: {
          source:
            "/**\n * Loads the named account from the local store.\n * @param {string} key - The stable account key.\n * @param {number} [limit] - The optional result count.\n * @return {string} The selected account value.\n */\nconst load = (key: string, limit?: number): string => key;",
        },
        rule: "policy/tsdoc",
        expected: [],
      },
    ],
  },
  {
    name: "rejects empty, placeholder, punctuation-only, and borrowed ancestor docs",
    assertions: [
      {
        mode: "lines",
        fixture: {
          source:
            "/** */ function empty(): void {}\n/** TODO */ function later(): void {}\n/** 123 --- */ function unreadable(): void {}\n/** Represents the account store. */\nclass Store { read(): void {} }",
        },
        rule: "policy/tsdoc",
        expected: [1, 2, 3, 5],
      },
    ],
  },
  {
    name: "rejects renamed, extra, untyped, plural, and duplicate tags",
    assertions: [
      {
        mode: "lines",
        fixture: {
          source:
            "/** Loads the selected account.\n * @param {string} oldKey - The account key.\n * @param extra - An unused argument.\n * @returns {string} The account value.\n */\nfunction load(key: string): string { return key; }\n/** Clears the local account cache.\n * @return {void} No value is returned.\n * @return {void} No value is returned.\n */\nfunction clear(): void {}",
        },
        rule: "policy/tsdoc",
        expected: [6, 11],
      },
    ],
  },
  {
    name: "requires separate docs for nested and curried returned contracts",
    assertions: [
      {
        mode: "lines",
        fixture: {
          source:
            '/** Creates the account reader.\n * @param {string} prefix - The account namespace.\n * @return {Reader} The scoped account reader.\n */\nconst create = (prefix: string): Reader => (key: string) => key;\ntype Reader = (key: string) => string;\nconst values = items.map((item: string): string => item);\ntest("registers a result", (): void => {});\nconst Component = memo(() => <span />);',
          file: "packages/ui/src/Example.tsx",
        },
        rule: "policy/tsdoc",
        expected: [5, 6],
      },
    ],
  },
  {
    name: "recognizes callable properties and derived callable bindings",
    assertions: [
      {
        mode: "lines",
        fixture: {
          source:
            "type Service = { run: (key: string) => string };\ndeclare const factory: () => (key: string) => string;\nconst derived = factory();\nconst framework = useUnknownFrameworkHook();",
        },
        rule: "policy/tsdoc",
        expected: [1, 2, 2, 3],
      },
    ],
  },
  {
    name: "rejects inline decision strings, zero, one, and negative literals",
    assertions: [
      {
        mode: "lines",
        fixture: {
          source:
            'if (status === "ready") count += 1;\nif (count > 0) consume(-2, -3n);',
        },
        rule: "policy/magic-literal",
        expected: [1, 1, 2, 2, 2],
      },
    ],
  },
  {
    name: "allows const data, type literals, and module paths",
    assertions: [
      {
        mode: "lines",
        fixture: {
          source:
            'import value from "@service/account";\nexport { value } from "@service/account";\n"use client";\nconst response = { status: "ready", limit: 1 } as const;\ntype Status = "ready" | "failed";\nconst module = import("@service/account");',
        },
        rule: "policy/magic-literal",
        expected: [],
      },
    ],
  },
  {
    name: "keeps literal profiles declarative instead of exempting functions",
    assertions: [
      {
        mode: "lines",
        fixture: {
          source:
            'export const keys = { state: "status", retry: 1 };\nfunction evaluate(value: string): boolean { return value === "ready"; }\nconst limits = [0, 1, -2];',
          file: "packages/account/src/account.constants.ts",
          policy: {
            allowsLiterals: true,
          },
        },
        rule: "policy/magic-literal",
        expected: [2],
      },
    ],
  },
  {
    name: "allows JSX presentation, CSS strings, and test descriptions only",
    assertions: [
      {
        mode: "lines",
        fixture: {
          source:
            'const view = <div className="p-4">Welcome</div>;\nconst css = { color: "red", display: "flex" } satisfies CSSProperties;\ntest("renders the account", () => expect(actual).toBe("ready"));',
          file: "packages/ui/src/Example.test.tsx",
          policy: {
            isTest: true,
          },
        },
        rule: "policy/magic-literal",
        expected: [3],
      },
    ],
  },
  {
    name: "allows real schema declarations but checks runtime validation branches",
    assertions: [
      {
        mode: "lines",
        fixture: {
          source:
            'import { z as schema } from "zod";\nconst account = schema.object({ status: schema.literal("ready") });\nconst runtime = schema.string().refine(value => value === "ready");\ndeclare const unrelated: { literal(value: string): boolean };\nconst decision = unrelated.literal("ready");',
        },
        rule: "policy/magic-literal",
        expected: [3, 5],
      },
    ],
  },
  {
    name: "reports the exact suppression source location",
    assertions: [
      {
        mode: "positions",
        fixture: {
          source: "const value = 1; // @ts-ignore explanation",
          file: "packages/account/src/ranges.ts",
        },
        rule: "policy/suppression",
        expected: [
          {
            file: "packages/account/src/ranges.ts",
            line: 1,
            column: 21,
            rule: "policy/suppression",
          },
        ],
      },
    ],
  },
  {
    name: "does not borrow a shared statement comment for another binding",
    assertions: [
      {
        mode: "lines",
        fixture: {
          source:
            "/** Loads the first value.\n * @return {void} No value is returned.\n */\nconst first = (): void => {}, second = (): void => {};",
        },
        rule: "policy/tsdoc",
        expected: [4],
      },
    ],
  },
  {
    name: "accepts owned inline documentation for a returned callable",
    assertions: [
      {
        mode: "lines",
        fixture: {
          source:
            "/** Creates the scoped account reader.\n * @param {string} prefix - The account namespace.\n * @return {Reader} The scoped account reader.\n */\nconst create = (prefix: string) =>\n  /** Reads the named account.\n   * @param {string} key - The account key.\n   * @return {string} The selected account value.\n   */\n  (key: string): string => key;",
        },
        rule: "policy/tsdoc",
        expected: [],
      },
    ],
  },
  {
    name: "rejects missing required parameter tags and accepts omitted optional tags",
    assertions: [
      {
        mode: "lines",
        fixture: {
          source:
            "/** Loads the named account.\n * @param {string} key - The stable account key.\n * @return {string} The selected account value.\n */\nfunction load(key: string, limit?: number): string { return key; }\n/** Loads the named account.\n * @return {string} The selected account value.\n */\nfunction missing(key: string): string { return key; }",
        },
        rule: "policy/tsdoc",
        expected: [9],
      },
    ],
  },
  {
    name: "checks interpolated template strings and numeric decision literals",
    assertions: [
      {
        mode: "lines",
        fixture: {
          source: `function format(value: string): string { return \`account:\${value}\`; }
const maximum = 10;
if (count < maximum - 1) consume(value);
const css = css\`color: red;\`;`,
        },
        rule: "policy/magic-literal",
        expected: [1, 2, 3],
      },
    ],
  },
  {
    name: "keeps runtime operations inside const data subject to extraction",
    assertions: [
      {
        mode: "lines",
        fixture: {
          source:
            'const data = { state: "ready", run: () => "runtime" } as const;\nconst computed = { state: value === "ready" } as const;\nconst plain = { state: "ready" };',
        },
        rule: "policy/magic-literal",
        expected: [1, 2, 3],
      },
    ],
  },
  {
    name: "recognizes real schema aliases and rejects shadowed schema names",
    assertions: [
      {
        mode: "lines",
        fixture: {
          source:
            'import { z as importedSchema } from "zod";\nconst schema = importedSchema;\nconst declared = schema.literal("ready");\nfunction decide(importedSchema: External): void {\n  importedSchema.literal("ready");\n}\nconst parsed = schema.string().parse("ready");',
        },
        rule: "policy/magic-literal",
        expected: [5, 7],
      },
    ],
  },
  {
    name: "allows module syntax while checking an ordinary function called require",
    assertions: [
      {
        mode: "lines",
        fixture: {
          source:
            'const external = require("@service/account");\nfunction run(require: (value: string) => string): void {\n  require("ready");\n}',
        },
        rule: "policy/magic-literal",
        expected: [3],
      },
    ],
  },
  {
    name: "uses imported callable parameter names from their original source",
    assertions: [
      {
        mode: "lines",
        fixture: {
          source:
            'import type { PolicyRule } from "../../../.biome/policy.types";\n/** Reports the selected source policy.\n * @param {RuleContext} context - The compiler source context.\n * @return {void} No value is returned.\n */\ndeclare const run: PolicyRule;',
        },
        rule: "policy/tsdoc",
        expected: [],
      },
    ],
  },
  {
    name: "limits presentation exceptions to strings in real presentation contexts",
    assertions: [
      {
        mode: "lines",
        fixture: {
          source:
            'const fake = { style: "ready" };\nconst view = <div data-count={1} title={"Account"}\n  style={{ color: "red", opacity: 0.5 }} />;',
          file: "packages/ui/src/Example.tsx",
        },
        rule: "policy/magic-literal",
        expected: [1, 2, 3],
      },
    ],
  },
  {
    name: "requires scalar constants to use an approved declaration profile",
    assertions: [
      {
        mode: "lines",
        fixture: {
          source: 'const state: string = "ready";\nconst retry: number = 1;',
          file: "packages/account/src/load.usecase.ts",
          policy: {
            allowsLiterals: false,
          },
        },
        rule: "policy/magic-literal",
        expected: [1, 2],
      },
      {
        mode: "lines",
        fixture: {
          source: 'const state: string = "ready";\nconst retry: number = 1;',
          file: "packages/account/src/account.constants.ts",
          policy: {
            allowsLiterals: true,
          },
        },
        rule: "policy/magic-literal",
        expected: [],
      },
    ],
  },
  {
    name: "accepts meaningful prose without imposing an English vocabulary list",
    assertions: [
      {
        mode: "lines",
        fixture: {
          source:
            "/** Extracts only string values from JSON syntax nodes.\n * @param {ReadonlyArray<string>} values - Candidate syntax values.\n * @return {ReadonlyArray<string>} The literal string contents.\n */\nconst stringValues = (values: ReadonlyArray<string>): string[] => [];\n/** Resolves private compiler aliases to their source directories.\n * @param {string} rootDirectory - The repository root containing tsconfig.\n * @return {ReadonlyArray<readonly [string, string]>} Prefix/directory pairs.\n */\nconst privateAliases = (rootDirectory: string): string[] => [];\n/** Reads workspace public contracts and source aliases from local files.\n * @param {string} rootDirectory - The repository root to inspect.\n * @return {ReadonlyArray<string>} Actual workspace import policies.\n */\nconst readWorkspaces = (rootDirectory: string): string[] => [];\n/** Executes every registered rule using one shared compiler program.\n * @param {string} rootDirectory - The repository root for files and metadata.\n * @param {ReadonlyArray<string>} inputs - Explicit paths or an empty full scan.\n * @return {PolicyScan} Source coverage and all unsuppressed policy violations.\n */\nconst inspectSources = (rootDirectory: string, inputs: ReadonlyArray<string>): PolicyScan => ({});\n/** Resets.\n * @return {void} Nothing.\n */\nfunction reset(): void {}",
        },
        rule: "policy/tsdoc",
        expected: [],
      },
    ],
  },
  {
    name: "does not require fresh TSDoc on callable iteration bindings",
    assertions: [
      {
        mode: "lines",
        fixture: {
          source:
            "/** Runs one documented source policy.\n * @param {string} context - The source context.\n * @return {void} No value is returned.\n */\n type Callback = (context: string) => void;\ndeclare const rules: ReadonlyArray<Callback>;\nfor (const rule of rules) {\n  const innerAlias = rule;\n  innerAlias(context);\n}\nfor (const key in registry) consume(key);\nconst alias: Callback = rules[0];\nconst defined = (context: string): void => {};",
        },
        rule: "policy/tsdoc",
        expected: [8, 12, 13],
      },
    ],
  },
  {
    name: "checks runtime Drizzle predicates through named and namespace imports",
    assertions: [
      {
        mode: "lines",
        fixture: {
          source:
            'import { eq as equals, gt, inArray } from "drizzle-orm";\nconst query = equals(field, "runtime-state");\nconst range = gt(field, 1);\nconst choices = inArray(field, ["ready", "pending"]);\nimport * as drizzle from "drizzle-orm";\nconst namespaced = drizzle.eq(field, "runtime-state");\nimport { eq } from "drizzle-orm/sql/expressions/conditions";\nconst nestedImport = eq(field, "runtime-state");\nconst alias = equals;\nconst aliased = alias(field, "runtime-state");',
        },
        rule: "policy/magic-literal",
        expected: [2, 3, 4, 4, 6, 8, 10],
      },
    ],
  },
  {
    name: "preserves imported Drizzle table schema enum and column declarations",
    assertions: [
      {
        mode: "lines",
        fixture: {
          source:
            'import { pgTable as table, pgEnum, pgSchema, text, integer, index } from "drizzle-orm/pg-core";\nconst state = pgEnum("state", ["pending", "ready"]);\nconst account = table("account", { state: text("state").default("pending"), retry: integer("retry").default(1) });\nconst tenant = pgSchema("tenant");\nconst nested = tenant.table("item", { name: text("name") });\nconst byName = index("item_name");\nimport * as pg from "drizzle-orm/pg-core";\nconst namespaceTable = pg.pgTable("namespace", { name: pg.text("name") });\nconst core = pg;\nconst throughAlias = core.text("name");',
        },
        rule: "policy/magic-literal",
        expected: [],
      },
    ],
  },
  {
    name: "does not treat Drizzle schema utilities as declaration builders",
    assertions: [
      {
        mode: "lines",
        fixture: {
          source:
            'import { isPgSchema } from "drizzle-orm/pg-core";\nconst tested = isPgSchema("runtime-state");\nimport * as pg from "drizzle-orm/pg-core";\nconst namespaceTested = pg.isPgSchema("runtime-state");',
        },
        rule: "policy/magic-literal",
        expected: [2, 4],
      },
    ],
  },
  {
    name: "checks Effect Schema runtime predicates and aliased decoders",
    assertions: [
      {
        mode: "lines",
        fixture: {
          source:
            'import { Schema } from "effect";\nconst checked = Schema.is(Schema.String)("runtime-state");\nimport { is as predicate, decodeUnknownSync as decode, Literal } from "effect/Schema";\nconst named = predicate(Literal("ready"))("runtime-state");\nconst decoded = decode(Schema.String)("runtime-state");\nconst indirect = predicate;\nconst indirectResult = indirect(Schema.String)("runtime-state");',
        },
        rule: "policy/magic-literal",
        expected: [2, 4, 5, 7],
      },
    ],
  },
  {
    name: "preserves Effect Schema literals filters and annotation declarations",
    assertions: [
      {
        mode: "lines",
        fixture: {
          source:
            'import { Schema } from "effect";\nconst state = Schema.Literals(["ready", "failed"]);\nconst filter = Schema.String.check(Schema.isStartsWith("prefix"));\nimport { Literal as literal, isIncludes } from "effect/Schema";\nconst named = literal("ready");\nconst namedFilter = Schema.String.check(isIncludes("needle"));',
        },
        rule: "policy/magic-literal",
        expected: [],
      },
    ],
  },
  {
    name: "checks runtime expressions nested inside declarative schema calls",
    assertions: [
      {
        mode: "lines",
        fixture: {
          source:
            'import { pgTable, text } from "drizzle-orm/pg-core";\nimport { eq } from "drizzle-orm";\nconst table = pgTable("account", { state: text("state").default(eq(field, "runtime-state")) });\nimport { z } from "zod";\nconst schema = z.object({ state: value === "runtime-state" });',
        },
        rule: "policy/magic-literal",
        expected: [3, 5],
      },
    ],
  },
  {
    name: "preserves declarative Drizzle SQL fragments only in approved profiles",
    assertions: [
      {
        mode: "lines",
        fixture: {
          source:
            "import { sql } from \"drizzle-orm\";\nconst condition = sql`status = 'ready'`;",
          file: "packages/infrastructure/src/tables/account.table.ts",
          policy: {
            allowsLiterals: true,
          },
        },
        rule: "policy/magic-literal",
        expected: [],
      },
      {
        mode: "lines",
        fixture: {
          source:
            "import { sql } from \"drizzle-orm\";\nconst condition = sql`status = 'ready'`;",
          file: "packages/account/src/load.usecase.ts",
          policy: {
            allowsLiterals: false,
          },
        },
        rule: "policy/magic-literal",
        expected: [2],
      },
    ],
  },
];

export type {
  DocumentationAssertion,
  DocumentationCase,
  ExpectedDocumentationPosition,
};
export { documentationCasePattern, documentationCases, documentationLineMode };
