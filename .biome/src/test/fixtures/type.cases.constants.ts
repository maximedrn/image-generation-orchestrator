import type { FilePolicy, RuleId } from "#policy/main/policy/policy.types";

const returnTypeSource: string = `
import type { WrappedResult as Renamed } from "./type.return-type.types";
declare function value(): string;
type Direct = ReturnType<typeof value>;
type Imported = Renamed<typeof value>;
namespace Models {
  export type Wrapped<T extends (...args: never[]) => unknown> = ReturnType<T>;
}
type Qualified = Models.Wrapped<typeof value>;
`;

const manualCheckSource: string = `
declare const value: unknown;
value === null;
undefined != value;
value !== (void 0);
NaN == value;
value === globalThis.NaN;
Number.NaN !== value;
`;

const syntaxSource: string = `
declare const value: unknown;
const typed: string = value as string;
const angle: string = <string>value;
const definite: unknown = value!;
const description: string = typeof value;
type Query = typeof value;
const frozen = { kind: "ready" } as const;
`;

const explicitAnySource: string = `
type Unsafe = any;
declare function unsafe(value: any): any;
`;

const implicitAnySource: string = `
function identity(value) { return value; }
let untyped;
const decoded = JSON.parse("{}");
const { missing } = JSON.parse("{}");
interface Contract { convert(value); }
`;

const explicitContractsSource: string = `
function transform(input) {
  const first = input, second = input;
  const { nested } = input;
  const values: number[] = [1];
  return values.map((value) => value);
}
`;

const allowedContractsSource: string = `
import { Schema } from "effect";
const User = Schema.Struct({ name: Schema.String });
type User = typeof User.Type;
const Modes = { ready: "ready", waiting: "waiting" } as const;
const identity: (value: string) => string = (value) => value;
const curried: (value: string) => (next: string) => string =
  (value) => (next) => value + next;
function read(input: User): string { return input.name; }
`;

const derivedTableSource: string = `
import { pgTable as table, pgSchema, text, customType } from "drizzle-orm/pg-core";
const user = table("users", { id: text("id") });
const catalog = pgSchema("pg_catalog");
const relation = catalog.table("pg_class", { name: text("relname") });
const numeric = customType<{ data: string }>({ dataType: () => "numeric" });
const unrelated = new Map<string, string>();
`;

const tableCallbackSource: string = `
import { pgTable, text, unique } from "drizzle-orm/pg-core";
const user = pgTable("users", { id: text("id") },
  (table) => [unique().on(table.id)]);
const own = (value) => value;
`;

const nullableSource: string = `
import type { Effect } from "effect";
type Maybe<T> = T | null;
type Later<T> = Promise<T>;
type Task<T> = Effect.Effect<T, Error | null>;
declare function plain(): Maybe<string>;
declare function asynchronous(): Later<string | undefined>;
declare function effectful(): Task<string | null>;
function inferred() { return Math.random() ? "ok" : null; }
const read: () => string | undefined = () => undefined;
`;

const allowedReturnsSource: string = `
import type { Effect, Option } from "effect";
interface Record { readonly note: string | null; }
declare function read(input: string | null): string;
declare function absence(): Effect.Effect<Option.Option<string>, Error | null>;
declare function ignored(): void;
const callback: (value: string | undefined) => void =
  (value) => { console.log(value); };
`;

const frameworkReturnsSource: string = `
import type { FunctionComponent } from "react";
const Empty: FunctionComponent = () => null;
function accidental(): string | null { return null; }
`;

/** A compiler input with independently expected diagnostic lines. */
interface TypePolicyCase {
  readonly name: string;
  readonly source: string;
  readonly rule: RuleId;
  readonly lines: ReadonlyArray<number>;
  readonly file?: string;
  readonly policy?: Partial<FilePolicy>;
}

const typeFixtureSettings = {
  literalContractFile: "node_modules/effect/policy-literals.d.ts",
  frameworkContractFile: "node_modules/@types/react/index.d.ts",
  frameworkContractSource:
    "export interface FunctionComponent { (): string | null; }",
  literalContractSource: 'export type ExternalMode = "image" | "video";',
  modelContractFile: "node_modules/effect/policy-model.d.ts",
  modelContractSource:
    "export type Component = (props: { id: string }) => ReturnType<() => string>;\nexport type Components = { readonly render: Component; readonly label: ReturnType<() => string> };\nexport type Wrapped<T extends (...args: never[]) => unknown> = ReturnType<T>;",
  voidContractFile: "node_modules/effect/policy-callback.d.ts",
  voidContractSource:
    "export declare function mount(callback: () => void | (() => void)): void;\nexport declare function serve(callback: () => Promise<Response | void>): void;\nexport declare function serveUnion(callback: (() => Promise<Response>) | (() => Promise<Response | void>)): void;",
  title: "compiler-backed type policy",
  defaultFile: "packages/account/src/type-probe.ts",
  dependencyFile: ".biome/src/test/fixtures/type.return-type.types.ts",
  dependencyText: "../fixtures/type.return-type.types.ts.txt",
  encoding: "utf8",
} as const;

const typePolicyCases: ReadonlyArray<TypePolicyCase> = [
  {
    name: "rejects direct aliases of named and qualified types",
    source: `interface Original { readonly value: string; }
type Renamed = Original;
type Grouped = (Original);
namespace Models { export interface Item { readonly value: string; } }
type Qualified = Models.Item;
type Imported = import("../../../node_modules/effect/policy-literals").ExternalMode;`,
    rule: "policy/direct-type-alias",
    lines: [2, 3, 5, 6],
  },
  {
    name: "rejects generic aliases that only forward their parameters",
    source: `type Settled<T> = PromiseSettledResult<T>;
type Dictionary<K, V> = Map<K, V>;
type Unused<T> = Date;
type Identity<T> = T;
type Grouped<T> = Promise<(T)>;`,
    rule: "policy/direct-type-alias",
    lines: [1, 2, 3, 4, 5],
  },
  {
    name: "preserves generic aliases with specialized constraints or defaults",
    source: `type TextPromise<T extends string = string> = Promise<T>;
interface Box<T extends string = string> { value: T; }
type Defaulted<T extends string = "image"> = Box<T>;
type Narrowed<T extends "image" = "image"> = Box<T>;
type Required<T extends string> = Box<T>;`,
    rule: "policy/direct-type-alias",
    lines: [],
  },
  {
    name: "rejects generic forwards with unchanged constraints and defaults",
    source: `interface Box<T extends string = string> { value: T; }
type Renamed<T extends string = string> = Box<T>;
interface Pair<A, B = A> { first: A; second: B; }
type RenamedPair<T, U = T> = Pair<T, U>;
interface ListPair<A, B = ReadonlyArray<A>> { first: A; second: B; }
type RenamedListPair<T, U = ReadonlyArray<T>> = ListPair<T, U>;`,
    rule: "policy/direct-type-alias",
    lines: [2, 4, 6],
  },
  {
    name: "preserves required parameters when merged targets add defaults",
    source: `interface Box<T> { value: T; }
interface Box<T = string> {}
type RequiredBox<T> = Box<T>;`,
    rule: "policy/direct-type-alias",
    lines: [],
  },
  {
    name: "rejects forwards that preserve merged target defaults",
    source: `interface Box<T> { value: T; }
interface Box<T = string> {}
type SameBox<T = string> = Box<T>;`,
    rule: "policy/direct-type-alias",
    lines: [3],
  },
  {
    name: "rejects primitive aliases in declarations and tests",
    source: `type Text = string;
type Count = number;
type Flag = boolean;
type Empty = unknown;`,
    rule: "policy/direct-type-alias",
    lines: [1, 2, 3, 4],
    file: "packages/account/src/tests/aliases.constants.ts",
    policy: { allowsLiterals: true, isTest: true },
  },
  {
    name: "preserves contracts that construct, specialize or derive types",
    source: `const Mode = { image: "image", video: "video" } as const;
type Mode = (typeof Mode)[keyof typeof Mode];
type Optional = Mode | undefined;
type Mapper = (value: string) => string;
type Row = { readonly value: string };
type Mapped<T> = { readonly [K in keyof T]: T[K] };
type Specialized = Promise<string>;
type Wrapped<T> = Promise<{ value: T }>;
type ArrayOfRows = ReadonlyArray<Row>;
type Branded = string & { readonly brand: true };
type Tuple = readonly [string, number];
type Indexed<T> = T[keyof T];`,
    rule: "policy/direct-type-alias",
    lines: [],
  },
  {
    name: "rejects hardcoded string unions in aliases and inline contracts",
    source: `type Mime = "image/webp" | "image/jpeg";
interface Options { kind: "image" | "video"; }
declare function select(kind: "image" | "video"): "ready" | "waiting";
type Grouped = ("image") | ("video");
type Mixed = "fallback" | Error;
type Nested = Promise<Array<"image" | "video">>;`,
    rule: "policy/literal-union",
    lines: [1, 2, 3, 3, 4, 5, 6],
  },
  {
    name: "rejects hardcoded numeric and bigint union members",
    source: `type Status = 200 | 201;
type Direction = -1 | 1;
type Counter = 1n | -2n;
type Mixed = 0 | Error;`,
    rule: "policy/literal-union",
    lines: [1, 2, 3, 4],
  },
  {
    name: "rejects static template literal union members",
    source: "type Mode = `image` | `video`;",
    rule: "policy/literal-union",
    lines: [1],
  },
  {
    name: "keeps the union ban in constants and test declarations",
    source: 'type Mode = "image" | "video";',
    rule: "policy/literal-union",
    lines: [1],
    file: "packages/account/src/tests/modes.constants.ts",
    policy: { allowsLiterals: true, isTest: true },
  },
  {
    name: "derives unions from const objects, tuples and individual members",
    source: `const Mode = { image: "image", video: "video" } as const;
type Mode = (typeof Mode)[keyof typeof Mode];
const Status = [200, 201] as const;
type Status = (typeof Status)[number];
type Selected = typeof Mode.image | typeof Mode.video;
type Optional = Mode | undefined;
type Record = { kind: "image" } | { kind: "video" };
type Nullable = string | null;
type Flag = boolean | Error;`,
    rule: "policy/literal-union",
    lines: [],
  },
  {
    name: "preserves external literal unions without inspecting dependencies",
    source: `import type { ExternalMode } from "../../../node_modules/effect/policy-literals";
type Mode = ExternalMode;
interface Options { kind: ExternalMode; }`,
    rule: "policy/literal-union",
    lines: [],
  },
  {
    name: "reads each external union callback instead of a synthesized signature",
    source: `import { serveUnion } from "../../../node_modules/effect/policy-callback";
serveUnion(async () => Math.random() ? new Response() : undefined);
declare function own(): Promise<Response | undefined>;`,
    rule: "policy/nullable-return",
    lines: [3],
  },
  {
    name: "preserves external models while rejecting transparent utility aliases",
    source: `import type { Component, Components, Wrapped } from "../../../node_modules/effect/policy-model";
declare const component: Component;
declare const components: Components;
type Direct = Wrapped<() => string>;`,
    rule: "policy/return-type",
    lines: [4],
  },
  {
    name: "preserves external void callbacks while rejecting null success",
    source: `import { mount, serve } from "../../../node_modules/effect/policy-callback";
mount(() => Math.random() ? () => {} : undefined);
serve(async () => Math.random() ? new Response() : undefined);
mount(() => Math.random() ? null : undefined);
declare function own(): string | undefined;`,
    rule: "policy/nullable-return",
    lines: [4, 5],
  },
  {
    name: "preserves checked const data without exempting scalar inference",
    source: `const data = { enabled: true } as const satisfies { enabled: boolean };
const scalar = (1 as const) satisfies number;`,
    rule: "policy/explicit-type",
    lines: [2],
  },
  {
    name: "preserves optional framework schema callbacks with real contracts",
    source: tableCallbackSource,
    rule: "policy/explicit-type",
    lines: [5, 5, 5],
  },
  {
    name: "preserves derived Drizzle declarations and checks runtime bindings",
    source: derivedTableSource,
    rule: "policy/explicit-type",
    lines: [7],
  },
  {
    name: "distinguishes nullable index fields from nullable return contracts",
    source: `type Data = string | null | { readonly [key: string]: Data };
declare function record(): { readonly [key: string]: Data };
declare function guard(value: Data): value is { readonly [key: string]: Data };
declare function accidental(): Data;`,
    rule: "policy/nullable-return",
    lines: [4],
  },
  {
    name: "rejects inferred any in source-owned computed index fields",
    source: `declare const text: string;
declare const key: string;
const data = { [key]: JSON.parse(text) } as const;`,
    rule: "policy/no-any",
    lines: [3],
  },
  {
    name: "checks branded Effect values while preserving branded Option values",
    source: `import type { Effect, Option } from "effect";
type Brand = { readonly brand: true };
declare const bad: Effect.Effect<null> & Brand;
declare const good: Effect.Effect<Option.Option<string>, Error | null> & Brand;`,
    rule: "policy/nullable-return",
    lines: [3],
  },
  {
    name: "rejects inferred any in an owned const object property",
    source: `declare const text: string;
const data = { value: JSON.parse(text) } as const;`,
    rule: "policy/no-any",
    lines: [2],
  },
  {
    name: "rejects inferred any in nested owned objects and arrays",
    source: `declare const text: string;
const data = { rows: [{ nested: { value: JSON.parse(text) } }] } as const;`,
    rule: "policy/no-any",
    lines: [2],
  },
  {
    name: "rejects inferred any in an owned object return contract",
    source: `declare const text: string;
function read() { return { value: JSON.parse(text) }; }`,
    rule: "policy/no-any",
    lines: [2],
  },
  {
    name: "does not inspect unrelated external object internals for any",
    source: `declare const text: string;
const expression = new RegExp(text);
const runtime = JSON;`,
    rule: "policy/no-any",
    lines: [],
  },
  {
    name: "rejects nullable success in branded Effect intersections",
    source: `import type { Effect } from "effect";
declare function task(): Effect.Effect<string | null> & { readonly brand: true };`,
    rule: "policy/nullable-return",
    lines: [2],
  },
  {
    name: "rejects nullable success in branded Promise intersections",
    source: `type Brand = { readonly brand: true };
declare function task(): Promise<string | undefined> & Brand;`,
    rule: "policy/nullable-return",
    lines: [2],
  },
  {
    name: "rejects nullable success across branded Promise and Effect wrappers",
    source: `import type { Effect } from "effect";
declare function task(): Promise<Effect.Effect<null> & { readonly inner: true }>
  & { readonly outer: true };`,
    rule: "policy/nullable-return",
    lines: [2],
  },
  {
    name: "preserves branded Option success and nullable Effect errors",
    source: `import type { Effect, Option } from "effect";
type Brand = { readonly brand: true };
declare function task(): Effect.Effect<Option.Option<string>, Error | null> & Brand;
declare function strict(): Effect.Effect<string, Error | undefined> & Brand;
declare function later(): Promise<Option.Option<string>> & Brand;
declare function record(): Promise<{ readonly note: string | null }> & Brand;`,
    rule: "policy/nullable-return",
    lines: [],
  },
  {
    name: "requires an explicit contract on the iterable source",
    source: `const values = ["value"];
for (const value of values) { console.log(value); }`,
    rule: "policy/explicit-type",
    lines: [1, 2],
  },
  {
    name: "preserves any diagnostics on iteration bindings",
    source: `declare const values: ReadonlyArray<any>;
for (const value of values) { console.log(value); }`,
    rule: "policy/no-any",
    lines: [1, 2],
  },
  {
    name: "derives for-of binding contracts from explicitly typed iterables",
    source: `const values: ReadonlyArray<string> = [];
for (const value of values) { console.log(value); }
const records: ReadonlyArray<{ name: string }> = [];
for (const { name } of records) { console.log(name); }`,
    rule: "policy/explicit-type",
    lines: [],
  },
  {
    name: "rejects utility references through imported and qualified aliases",
    source: returnTypeSource,
    rule: "policy/return-type",
    lines: [4, 5, 7, 9],
    file: ".biome/src/test/fixtures/type.consumer.ts",
  },
  {
    name: "does not reject an unrelated local ReturnType declaration",
    source: `export {};
type ReturnType<T> = { value: T }; type Safe = ReturnType<string>;`,
    rule: "policy/return-type",
    lines: [],
  },
  {
    name: "rejects nullish and NaN equality operands in either position",
    source: manualCheckSource,
    rule: "policy/manual-nullish-check",
    lines: [3, 4, 5, 6, 7, 8],
  },
  {
    name: "permits optional access, coalescing and semantic predicates",
    source: `import { Option, Predicate, Schema } from "effect";
declare const item: { name?: string } | undefined;
const label: string = item?.name ?? "none";
Predicate.isNull(item); Option.fromNullishOr(item);
Schema.is(Schema.String)(item);`,
    rule: "policy/manual-nullish-check",
    lines: [],
  },
  {
    name: "respects shadowed undefined and NaN names",
    source: `function compare(undefined: number, NaN: number): boolean {
return undefined === NaN;
}`,
    rule: "policy/manual-nullish-check",
    lines: [],
  },
  {
    name: "rejects runtime typeof while allowing a type query",
    source: syntaxSource,
    rule: "policy/runtime-typeof",
    lines: [6],
  },
  {
    name: "rejects both assertion syntaxes while preserving as const",
    source: syntaxSource,
    rule: "policy/type-assertion",
    lines: [3, 4],
  },
  {
    name: "rejects expression non-null assertions",
    source: syntaxSource,
    rule: "policy/non-null-assertion",
    lines: [5],
  },
  {
    name: "rejects each explicit any type",
    source: explicitAnySource,
    rule: "policy/no-any",
    lines: [2, 3, 3],
  },
  {
    name: "rejects inferred any bindings and inferred any returns",
    source: implicitAnySource,
    rule: "policy/no-any",
    lines: [2, 2, 3, 4, 5, 6, 6],
  },
  {
    name: "keeps unknown valid and does not traverse library declarations",
    source: `const parsed: unknown = JSON.parse("{}");
function preserve(value: unknown): unknown { return value; }`,
    rule: "policy/no-any",
    lines: [],
  },
  {
    name: "requires local, parameter, return and inline callback contracts",
    source: explicitContractsSource,
    rule: "policy/explicit-type",
    lines: [2, 2, 3, 3, 4, 6, 6],
  },
  {
    name: "accepts Schema, const-object and contextual callable derivation",
    source: allowedContractsSource,
    rule: "policy/explicit-type",
    lines: [],
  },
  {
    name: "does not treat an arbitrary Schema-shaped object as a schema",
    source: `const Schema: { Struct: () => string } = { Struct: (): string => "" };
const untyped = Schema.Struct();`,
    rule: "policy/explicit-type",
    lines: [2],
  },
  {
    name: "rejects nullable return aliases, promises and Effect success",
    source: nullableSource,
    rule: "policy/nullable-return",
    lines: [6, 7, 8, 9, 10],
  },
  {
    name: "preserves nullable inputs, fields, Effect errors and Option success",
    source: allowedReturnsSource,
    rule: "policy/nullable-return",
    lines: [],
  },
  {
    name: "allows actual framework component contracts without a UI exemption",
    source: frameworkReturnsSource,
    rule: "policy/nullable-return",
    lines: [4],
    file: "packages/ui/src/type-probe.tsx",
  },
  {
    name: "rejects untyped business callbacks even in a UI file",
    source: "const values: number[] = [1]; values.map((value) => value);",
    rule: "policy/explicit-type",
    lines: [1, 1],
    file: "packages/ui/src/type-probe.tsx",
  },
  {
    name: "rejects inferred any inside compiler-resolved wrapper arguments",
    source: `const decoded = Promise.resolve(JSON.parse("{}"));
async function decode() { return JSON.parse("{}"); }
let values = [];`,
    rule: "policy/no-any",
    lines: [1, 2, 3],
  },
  {
    name: "does not duplicate explicitly annotated destructuring any",
    source: `declare const input: { value: unknown };
const { value }: { value: any } = input;`,
    rule: "policy/no-any",
    lines: [2],
  },
  {
    name: "requires class field contracts and accepts an explicit outer curry",
    source: `class Container { readonly inferred = "value"; }
function curry(value: string): (next: string) => string {
  return (next) => value + next;
}`,
    rule: "policy/explicit-type",
    lines: [1],
  },
  {
    name: "rejects nullable Effect values while preserving nullable record fields",
    source: `import { Effect } from "effect";
const nullable: Effect.Effect<string | null> = Effect.succeed(null);
const inferred = Effect.succeed(undefined);
const record: { field: string | null } = { field: null };`,
    rule: "policy/nullable-return",
    lines: [2, 3],
  },
  {
    name: "rejects nullable inferred callbacks with only unknown outer contracts",
    source: `const callback: unknown = () => null;
const callback2: object = () => undefined;`,
    rule: "policy/nullable-return",
    lines: [1, 2],
  },
  {
    name: "does not accept unknown as a contextual callable contract",
    source: "const callback: unknown = (value) => value;",
    rule: "policy/explicit-type",
    lines: [1, 1],
  },
  {
    name: "does not report generic containers around a forbidden utility twice",
    source: `declare function value(): string;
type Result = Promise<ReturnType<typeof value>>;`,
    rule: "policy/return-type",
    lines: [2],
  },
  {
    name: "rejects nullable business callbacks passed to generic library helpers",
    source: `import { Effect } from "effect";
const source: Effect.Effect<string> = Effect.succeed("ok");
const mapped = Effect.map(source, (): string | null => null);`,
    rule: "policy/nullable-return",
    lines: [3, 3],
  },
  {
    name: "resolves forbidden aliases referenced through import type syntax",
    source: `declare function value(): string;
type Result = import("./type.return-type.types").WrappedResult<typeof value>;`,
    rule: "policy/return-type",
    lines: [2],
    file: ".biome/src/test/fixtures/type.consumer.ts",
  },
  {
    name: "resolves global sentinel properties accessed by literal keys",
    source: `declare const value: unknown;
value === Number["NaN"];
globalThis["undefined"] !== value;
const custom: { NaN: number } = { NaN: 1 };
custom["NaN"] === value;`,
    rule: "policy/manual-nullish-check",
    lines: [2, 3],
  },
];

export type { TypePolicyCase };
export { typeFixtureSettings, typePolicyCases };
