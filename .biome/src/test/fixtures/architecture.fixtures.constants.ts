import path from "node:path";
import type { RuleId, WorkspacePackage } from "#policy/main/policy/policy.types";
import type { SourceFixture } from "#policy/test/fixtures/analyze.utils";

/** A source case with independently chosen expected rule identifiers. */
interface ArchitectureFixture extends SourceFixture {
  readonly name: string;
  readonly expected: ReadonlyArray<RuleId>;
}

const accountDirectory: string = "packages/account";
const billingDirectory: string = "packages/billing";

const architectureWorkspaces: ReadonlyArray<WorkspacePackage> = [
  {
    name: "@service/account",
    directory: path.join(process.cwd(), accountDirectory),
    publicExports: ["./api", "./models/*"],
    privateAliases: ["@account/"],
  },
  {
    name: "@service/billing",
    directory: path.join(process.cwd(), billingDirectory),
    publicExports: [".", "./api", "./models/*"],
    privateAliases: ["@billing/*"],
  },
];

const selectiveWorkspaces: ReadonlyArray<WorkspacePackage> = [
  {
    name: "@service/account",
    directory: path.join(process.cwd(), accountDirectory),
    publicExports: [
      "./*",
      "./private/visible",
      "./private/open/*",
      "./types/*",
    ],
    blockedExports: ["./secret", "./private/*", "./types/*.private"],
    privateAliases: ["@account/"],
  },
];

const architectureFixtures: ReadonlyArray<ArchitectureFixture> = [
  {
    name: "rejects native instance checks including nested and negated forms",
    source:
      "value instanceof Error; !(value instanceof Date); value instanceof errors.Failed;",
    expected: ["policy/instanceof", "policy/instanceof", "policy/instanceof"],
  },
  {
    name: "rejects native instance checks in tests and tooling",
    file: ".biome/src/test/probe.test.ts",
    source: "value instanceof RegExp;",
    policy: { isTest: true, isBusiness: false },
    expected: ["policy/instanceof"],
  },
  {
    name: "preserves schema instance guards and unrelated text",
    source:
      "import { Schema } from 'effect'; Schema.is(Schema.instanceOf(Error))(value); const text = 'value instanceof Error';",
    expected: [],
  },
  {
    name: "recognizes a cached promise returned immediately after assignment",
    source: `let memo: Promise<number> | undefined;
function cached(): Promise<number> {
  memo ??= Promise.resolve(1);
  return memo;
}
function ignored(other: Promise<number>): Promise<number> {
  memo = Promise.resolve(2);
  return other;
}`,
    expected: ["policy/floating-promise"],
  },
  {
    name: "keeps raw SQL visible through widened named declaration values",
    source: `import { sql } from "drizzle-orm";
const queries: { readonly read: string } = { read: "select id from users" };
const alias: string = queries.read;
const statement = sql\`\${alias}\`;
const expression: string = "count(*)";
const fragment = sql\`\${expression}\`;`,
    expected: ["policy/raw-sql"],
  },
  {
    name: "rejects throw and try in business code",
    source: "try { throw new Error('failure'); } catch (failure) {}",
    policy: { isBusiness: true },
    expected: ["policy/try-catch", "policy/business-exception"],
  },
  {
    name: "rejects try inside the policy engine",
    file: ".biome/src/main/cli/check.main.ts",
    source: "try { throw new Error('failure'); } catch (failure) {}",
    policy: { isBusiness: false },
    expected: ["policy/try-catch"],
  },
  {
    name: "rejects try in UI even at a runtime boundary",
    file: "packages/ui/src/site/Preference.client.tsx",
    source: "try { read(); } catch (error) { report(error); }",
    policy: { isBusiness: false, isRuntimeBoundary: true },
    expected: ["policy/try-catch"],
  },
  {
    name: "rejects try finally in application entrypoints",
    file: "apps/worker/src/main.ts",
    source: "try { start(); } finally { release(); }",
    policy: { isBusiness: false, isRuntimeBoundary: true },
    expected: ["policy/try-catch"],
  },
  {
    name: "rejects try in infrastructure gateways",
    file: "packages/infrastructure/src/storage/storage.gateway.ts",
    source: "try { read(); } catch { fallback(); }",
    policy: { isBusiness: false, isRuntimeBoundary: true },
    expected: ["policy/try-catch"],
  },
  {
    name: "rejects try with native Windows source paths",
    file: "apps\\worker\\src\\main.ts",
    source: "try { start(); } catch { report(); }",
    policy: { isBusiness: false, isRuntimeBoundary: true },
    expected: ["policy/try-catch"],
  },
  {
    name: "rejects try finally in tests while allowing technical throws",
    file: "packages/ui/src/tests/resource.test.tsx",
    source: "try { throw new Error(); } finally { release(); }",
    policy: { isBusiness: false, isTest: true },
    expected: ["policy/try-catch"],
  },
  {
    name: "rejects object and array binding declarations",
    source: "const { value } = record; const [first] = values;",
    expected: ["policy/no-destructuring", "policy/no-destructuring"],
  },
  {
    name: "rejects defaulted object parameters and tuple parameters",
    source:
      "function read({ value = fallback }) {} const fn = ([first]) => first;",
    expected: ["policy/no-destructuring", "policy/no-destructuring"],
  },
  {
    name: "rejects nested patterns and object or array rest bindings",
    source:
      "const { nested: { value }, ...rest } = record; const [first, ...tail] = values;",
    expected: [
      "policy/no-destructuring",
      "policy/no-destructuring",
      "policy/no-destructuring",
    ],
  },
  {
    name: "rejects destructuring assignments and loop targets",
    source:
      "({ value } = record); [first] = values; for ([key, value] of entries) {}",
    expected: [
      "policy/no-destructuring",
      "policy/no-destructuring",
      "policy/no-destructuring",
    ],
  },
  {
    name: "rejects destructuring in tests and tooling too",
    file: ".biome/src/test/read.test.ts",
    source: "const { value } = record;",
    policy: { isTest: true, isBusiness: false },
    expected: ["policy/no-destructuring"],
  },
  {
    name: "preserves named imports object literals and spreads",
    source:
      "import { Effect } from 'effect'; const value = record.value; const copy = { ...record, value }; const array = [...values];",
    expected: [],
  },
  {
    name: "allows Effect.try in business code",
    source: "import { Effect } from 'effect'; Effect.try(() => 1);",
    policy: { isBusiness: true },
    expected: [],
  },
  {
    name: "rejects discarded native promises and bare void promises",
    source: "Promise.resolve(1); void Promise.resolve(2);",
    expected: ["policy/floating-promise", "policy/floating-promise"],
  },
  {
    name: "rejects void promises in returns callbacks and argument positions",
    source: `
function launch(): void { return void Promise.resolve(); }
const callback = (): void => void Promise.resolve();
declare const consume: (value: void) => void;
consume(void Promise.resolve());
`,
    expected: [
      "policy/floating-promise",
      "policy/floating-promise",
      "policy/floating-promise",
    ],
  },
  {
    name: "allows void returns with handled promises and synchronous operands",
    source: `
function launch(): void {
  return void Promise.resolve().catch((failure: unknown): void => {});
}
const callback = (): void => void 1;
`,
    expected: [],
  },
  {
    name: "uses promise types rather than async-looking names",
    source: `
declare const save: () => Promise<void>;
declare const saveAsync: () => void;
save();
saveAsync();
`,
    expected: ["policy/floating-promise"],
  },
  {
    name: "allows awaited returned and consumed stored promises",
    source: `
async function wait(): Promise<void> { await Promise.resolve(); }
function returnWork(): Promise<void> { return Promise.resolve(); }
const work: Promise<void> = Promise.resolve();
await work;
`,
    expected: [],
  },
  {
    name: "rejects promises abandoned in unused local variables",
    source: `
declare const save: () => Promise<void>;
const abandoned: Promise<void> = save();
function background(): void { const pending: Promise<void> = save(); }
`,
    expected: ["policy/floating-promise", "policy/floating-promise"],
  },
  {
    name: "allows stored handled and exported promises",
    source: `
const handled: Promise<void> = Promise.resolve().catch((): void => {});
export const initialization: Promise<void> = Promise.resolve();
`,
    expected: [],
  },
  {
    name: "allows explicit background rejection handlers",
    source: `
void Promise.resolve().catch((failure: unknown): void => {});
void Promise.resolve().then((): void => {}, (failure: unknown): void => {});
Promise.resolve().catch((failure: unknown): void => {});
`,
    expected: [],
  },
  {
    name: "rejects missing rejection handlers",
    source: `
void Promise.resolve().then((): void => {});
void Promise.resolve().catch(undefined);
void Promise.resolve().finally((): void => {});
`,
    expected: [
      "policy/floating-promise",
      "policy/floating-promise",
      "policy/floating-promise",
    ],
  },
  {
    name: "rejects conditional promise unions",
    source: "declare const result: Promise<void> | undefined; result;",
    expected: ["policy/floating-promise"],
  },
  {
    name: "allows synchronous objects with an unrelated then method",
    source: "const value = { then: (): void => {} }; value;",
    expected: [],
  },
  {
    name: "rejects real PromiseLike values",
    source: "declare const value: PromiseLike<void>; value;",
    expected: ["policy/floating-promise"],
  },
  {
    name: "rejects promises hidden in discarded arrays and comma expressions",
    source: `
[Promise.resolve(1), Promise.resolve(2).catch((): void => {})];
Promise.resolve(3), console.log('done');
`,
    expected: ["policy/floating-promise", "policy/floating-promise"],
  },
  {
    name: "rejects Effect execution outside runtime boundaries",
    source: `
import { Effect as Task } from 'effect';
Task.runSync(Task.succeed(1));
`,
    expected: ["policy/effect-runtime-boundary"],
  },
  {
    name: "rejects Effect and SQL aliases resolved through intermediary exports",
    source: `
import { Task, statement } from './bridge';
Task.runSync(Task.succeed(1));
statement\`SELECT * FROM users\`;
`,
    additionalSources: {
      "packages/account/src/bridge.ts": `
export { Effect as Task } from 'effect';
export { sql as statement } from 'drizzle-orm';
`,
    },
    expected: ["policy/effect-runtime-boundary", "policy/raw-sql"],
  },
  {
    name: "rejects namespace and direct runners through star reexports",
    source: `
import * as Task from './bridge';
import { runSync as execute } from './bridge';
Task.runSync(Task.succeed(1));
execute(Task.succeed(1));
`,
    additionalSources: {
      "packages/account/src/bridge.ts": "export * from 'effect/Effect';",
    },
    expected: [
      "policy/effect-runtime-boundary",
      "policy/effect-runtime-boundary",
    ],
  },
  {
    name: "allows unrelated APIs exposed through intermediary exports",
    source: `
import { Effect, sql } from './bridge';
Effect.runSync();
sql\`SELECT a label\`;
`,
    additionalSources: {
      "packages/account/src/bridge.ts":
        "export { Effect, sql } from './unrelated';",
      "packages/account/src/unrelated.ts": `
export const Effect = { runSync: (): void => {} };
export const sql = (parts: TemplateStringsArray): void => {};
`,
    },
    expected: [],
  },
  {
    name: "rejects Effect submodule and direct execution imports",
    source: `
import * as Task from 'effect/Effect';
import { runSync as execute } from 'effect/Effect';
Task.runSync(Task.succeed(1));
execute(Task.succeed(1));
`,
    expected: [
      "policy/effect-runtime-boundary",
      "policy/effect-runtime-boundary",
    ],
  },
  {
    name: "rejects locally aliased Effect execution",
    source: `
import { Effect } from 'effect';
const run = Effect.runSync;
const { runSync: execute } = Effect;
const Local = Effect;
run(Effect.succeed(1));
execute(Effect.succeed(1));
Local['runSync'](Effect.succeed(1));
`,
    expected: [
      "policy/no-destructuring",
      "policy/effect-runtime-boundary",
      "policy/effect-runtime-boundary",
      "policy/effect-runtime-boundary",
    ],
  },
  {
    name: "allows runtime boundary execution",
    source:
      "import { Effect } from 'effect'; Effect.runSync(Effect.succeed(1));",
    policy: { isRuntimeBoundary: true },
    expected: [],
  },
  {
    name: "rejects CommonJS Effect namespaces and destructured aliases",
    source: `
import Task = require('effect/Effect');
const { Effect: Local } = require('effect');
Task.runSync(Task.succeed(1));
Local.runSync(Local.succeed(1));
`,
    expected: [
      "policy/no-destructuring",
      "policy/effect-runtime-boundary",
      "policy/effect-runtime-boundary",
    ],
  },
  {
    name: "allows Effect execution in tests",
    source:
      "import { Effect } from 'effect'; Effect.runSync(Effect.succeed(1));",
    file: "packages/account/src/tests/execution.test.ts",
    policy: { isTest: true },
    expected: [],
  },
  {
    name: "allows unrelated run and shadowed Effect objects",
    source: `
import { Effect } from 'effect';
const worker = { runSync: (): void => {} };
worker.runSync();
function local(Effect: {runSync: () => void}): void { Effect.runSync(); }
`,
    expected: [],
  },
  {
    name: "rejects full Drizzle SQL templates but permits fragments",
    source: `
import { sql as statement } from 'drizzle-orm';
statement\`SELECT * FROM users\`;
statement\`insert into users (id) values (1)\`;
statement\`now()\`;
statement\`coalesce(\${1}, 0)\`;
`,
    expected: ["policy/raw-sql", "policy/raw-sql"],
  },
  {
    name: "rejects comments before full SQL statements",
    source: `
import { sql } from 'drizzle-orm';
sql\`/* query */ WITH users AS (SELECT 1) SELECT * FROM users\`;
sql\`-- query
DELETE FROM users\`;
`,
    expected: ["policy/raw-sql", "policy/raw-sql"],
  },
  {
    name: "rejects statically interpolated full SQL statements",
    source: `
import { sql } from 'drizzle-orm';
const keyword = 'SELECT';
sql\`\${keyword} * FROM users\`;
`,
    expected: ["policy/raw-sql"],
  },
  {
    name: "rejects raw escapes and local SQL aliases",
    source: `
import * as Drizzle from 'drizzle-orm';
const statement = Drizzle.sql;
const raw = statement.raw;
statement\`UPDATE users SET name = 'x'\`;
raw('now()');
`,
    expected: ["policy/raw-sql", "policy/raw-sql"],
  },
  {
    name: "rejects imported PostgreSQL clients and query aliases",
    source: `
import { Client as PgClient, Pool } from 'pg';
const client = new PgClient();
const pool = new Pool();
const query = client.query.bind(client);
await client.query('SELECT * FROM users');
await pool.query({ text: 'DELETE FROM users WHERE id = $1', values: [1] });
await query('INSERT INTO users (id) VALUES ($1)', [1]);
`,
    expected: ["policy/raw-sql", "policy/raw-sql", "policy/raw-sql"],
  },
  {
    name: "rejects textual execute calls on Drizzle databases",
    source: `
import { drizzle } from 'drizzle-orm/node-postgres';
const database = drizzle();
await database.execute('SELECT 1');
`,
    expected: ["policy/raw-sql"],
  },
  {
    name: "rejects PostgreSQL template clients and unsafe calls",
    source: `
import postgres from 'postgres';
const sql = postgres();
await sql\`SELECT * FROM users\`;
await sql.unsafe('SELECT 1');
`,
    expected: ["policy/raw-sql", "policy/raw-sql"],
  },
  {
    name: "does not exempt raw SQL in tests",
    source: "import { sql } from 'drizzle-orm'; sql.raw('SELECT 1');",
    file: "packages/account/src/tests/query.test.ts",
    policy: { isTest: true },
    expected: ["policy/raw-sql"],
  },
  {
    name: "allows raw SQL only in migration engines",
    source:
      "import { sql } from 'drizzle-orm'; sql.raw('CREATE TABLE users (id int)');",
    policy: { isMigration: true },
    expected: [],
  },
  {
    name: "allows innocent methods templates and SQL strings",
    source: `
const client = { query: (text: string): void => {}, execute: (text: string): void => {} };
const template = (parts: TemplateStringsArray): void => {};
client.query('SELECT a useful label');
client.execute('UPDATE a UI label');
template\`SELECT something\`;
const documentation: string = 'SELECT * FROM users';
`,
    expected: [],
  },
  {
    name: "rejects unexported workspace import and root",
    source: `
import { secret } from '@service/account/src/private';
import { account } from '@service/account';
`,
    file: "packages/billing/src/probe.ts",
    workspaces: architectureWorkspaces,
    expected: ["policy/private-import", "policy/private-import"],
  },
  {
    name: "rejects an exact blocked export inside a broad public pattern",
    source: "import { secret } from '@service/account/secret';",
    file: "packages/billing/src/probe.ts",
    workspaces: selectiveWorkspaces,
    expected: ["policy/private-import"],
  },
  {
    name: "rejects a blocked wildcard inside a broad public pattern",
    source: "import { secret } from '@service/account/private/secret';",
    file: "packages/billing/src/probe.ts",
    workspaces: selectiveWorkspaces,
    expected: ["policy/private-import"],
  },
  {
    name: "allows an exact public export over a broader blocked wildcard",
    source: "import { visible } from '@service/account/private/visible';",
    file: "packages/billing/src/probe.ts",
    workspaces: selectiveWorkspaces,
    expected: [],
  },
  {
    name: "allows a more specific public prefix over a blocked wildcard",
    source: "import { visible } from '@service/account/private/open/item';",
    file: "packages/billing/src/probe.ts",
    workspaces: selectiveWorkspaces,
    expected: [],
  },
  {
    name: "rejects a blocked suffix with the same prefix as a public pattern",
    source: "import { secret } from '@service/account/types/item.private';",
    file: "packages/billing/src/probe.ts",
    workspaces: selectiveWorkspaces,
    expected: ["policy/private-import"],
  },
  {
    name: "allows exact and wildcard public exports",
    source: `
import { account } from '@service/account/api';
import type { User } from '@service/account/models/user';
import type { Nested } from '@service/account/models/nested/user';
`,
    file: "packages/billing/src/probe.ts",
    workspaces: architectureWorkspaces,
    expected: [],
  },
  {
    name: "rejects another workspace private aliases and relative imports",
    source: `
import { secret } from '@account/private';
import { implementation } from '../../account/src/private';
`,
    file: "packages/billing/src/probe.ts",
    workspaces: architectureWorkspaces,
    expected: ["policy/private-import", "policy/private-import"],
  },
  {
    name: "allows private aliases inside their owning workspace",
    source: `
import { own } from '@account/private';
import { tool } from '#policy/policy.types';
import { external } from 'some-external-package/private';
`,
    file: "packages/account/src/probe.ts",
    workspaces: architectureWorkspaces,
    expected: [],
  },
  {
    name: "rejects private reexports dynamic imports types and require",
    source: `
export { secret } from '@account/private';
export * from '@service/account/private';
const load = (): Promise<unknown> => import('@account/private');
type Secret = import('@account/private').Secret;
const implementation = require('@account/private');
import internal = require('@account/private');
`,
    file: "packages/billing/src/probe.ts",
    workspaces: architectureWorkspaces,
    expected: [
      "policy/private-import",
      "policy/private-import",
      "policy/private-import",
      "policy/private-import",
      "policy/private-import",
      "policy/private-import",
    ],
  },
  {
    name: "rejects private dynamic imports through literal constant aliases",
    source: `
const moduleName = '@account/private';
const load = (): Promise<unknown> => import(moduleName);
const implementation = require(moduleName);
`,
    file: "packages/billing/src/probe.ts",
    workspaces: architectureWorkspaces,
    expected: ["policy/private-import", "policy/private-import"],
  },
  {
    name: "allows unrelated local require functions",
    source: `
function require(value: string): string { return value; }
const label: string = require('@account/private');
`,
    file: "packages/billing/src/probe.ts",
    workspaces: architectureWorkspaces,
    expected: [],
  },
];

export type { ArchitectureFixture };
export { architectureFixtures };
