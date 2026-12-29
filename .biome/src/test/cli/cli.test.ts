import { describe, expect, test } from "bun:test";
import { copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { Effect, identity } from "effect";
import { CliFixture } from "#policy/test/fixtures/cli.constants";

/** Real CLI output used for independent status and diagnostic assertions. */
interface CommandResult {
  readonly exit: number;
  readonly stdout: string;
  readonly stderr: string;
}

/**
 * Runs the actual policy entry point against an isolated source fixture.
 *
 * @param {string} name - The policy profile filename to create.
 * @param {string} source - The deliberately allowed or forbidden source text.
 * @return {CommandResult} The process status and captured real output.
 */
const runPolicy = (name: string, source: string): CommandResult => {
  const directory: string = mkdtempSync(path.join(tmpdir(), CliFixture.prefix));
  const filename: string = path.join(directory, name);
  writeFileSync(filename, source);
  return Effect.runSync(
    Effect.try({
      /**
       * Executes the guarded operation and captures its failure.
       * @return {CommandResult} The operation result.
       */
      try: (): CommandResult => {
        const result: Bun.SyncSubprocess<"pipe", "pipe"> = Bun.spawnSync(
          [
            process.execPath,
            CliFixture.noEnv,
            CliFixture.entry,
            CliFixture.json,
            filename,
          ],
          {
            cwd: process.cwd(),
            stdout: CliFixture.pipe,
            stderr: CliFixture.pipe,
          },
        );
        return {
          exit: result.exitCode,
          stdout: result.stdout.toString(),
          stderr: result.stderr.toString(),
        };
      },
      /**
       * Retains the original failure in the typed error channel.
       * @param {A} a - The original operation failure.
       * @return {A} The same failure value.
       */
      catch: identity,
    }).pipe(
      Effect.ensuring(
        Effect.sync((): void => {
          rmSync(directory, { recursive: true, force: true });
        }),
      ),
    ),
  );
};

describe("real policy entry points", (): void => {
  test("rejects native instance checks through the real CLI", (): void => {
    const result: CommandResult = runPolicy(
      CliFixture.forbiddenName,
      CliFixture.instanceCheck,
    );
    expect(result.exit).toBe(CliFixture.violation);
    expect(result.stdout).toContain(CliFixture.instanceCheckRule);
  });

  test("accepts Schema instance checks through the real CLI", (): void => {
    const result: CommandResult = runPolicy(
      CliFixture.forbiddenName,
      CliFixture.schemaCheck,
    );
    expect(result.exit).toBe(CliFixture.success);
    expect(result.stderr).toBe(CliFixture.empty);
  });

  test.each([CliFixture.groupedClasses, CliFixture.groupedHelperClasses])(
    "rejects raw and grouped helper classes through the real CLI: %s",
    (source: string): void => {
      const result: CommandResult = runPolicy(CliFixture.jsxName, source);
      expect(result.exit).toBe(CliFixture.violation);
      expect(result.stdout).toContain(CliFixture.classRule);
    },
  );

  test("accepts separate helper classes through the real CLI", (): void => {
    const result: CommandResult = runPolicy(
      CliFixture.jsxName,
      CliFixture.composedClasses,
    );
    expect(result.exit).toBe(CliFixture.success);
    expect(result.stderr).toBe(CliFixture.empty);
  });
  test("returns success for an approved constant declaration", (): void => {
    const result: CommandResult = runPolicy(
      CliFixture.declarationName,
      CliFixture.allowed,
    );
    expect(result.exit).toBe(CliFixture.success);
    expect(result.stderr).toBe(CliFixture.empty);
    const decoded: unknown = JSON.parse(result.stdout);
    expect(decoded).toMatchObject({ diagnostics: [] });
  });

  test("fails and names the violated rule for forbidden source", (): void => {
    const result: CommandResult = runPolicy(
      CliFixture.forbiddenName,
      CliFixture.forbidden,
    );
    expect(result.exit).toBe(CliFixture.violation);
    expect(result.stdout).toContain(CliFixture.expectedRule);
  });

  test("fails closed for malformed syntax rather than reporting green", (): void => {
    const result: CommandResult = runPolicy(
      CliFixture.brokenName,
      CliFixture.syntaxError,
    );
    expect(result.exit).toBe(CliFixture.invalid);
    expect(result.stderr).toContain(CliFixture.brokenName);
  });

  test("rejects literal unions through the real policy CLI", (): void => {
    const result: CommandResult = runPolicy(
      CliFixture.declarationName,
      CliFixture.literalUnion,
    );
    expect(result.exit).toBe(CliFixture.violation);
    expect(result.stdout).toContain(CliFixture.literalUnionRule);
  });

  test("rejects direct aliases through the real policy CLI", (): void => {
    const result: CommandResult = runPolicy(
      CliFixture.declarationName,
      CliFixture.directAlias,
    );
    expect(result.exit).toBe(CliFixture.violation);
    expect(result.stdout).toContain(CliFixture.directAliasRule);
  });

  test("accepts const-derived unions through the real policy CLI", (): void => {
    const result: CommandResult = runPolicy(
      CliFixture.declarationName,
      CliFixture.derivedUnion,
    );
    expect(result.exit).toBe(CliFixture.success);
    expect(result.stderr).toBe(CliFixture.empty);
  });

  test("keeps ReturnType forbidden through compiler policy", (): void => {
    const result: CommandResult = runPolicy(
      CliFixture.forbiddenName,
      CliFixture.returnType,
    );
    expect(result.exit).toBe(CliFixture.violation);
    expect(result.stdout).toContain(CliFixture.returnTypeRule);
  });

  test("keeps driver imports forbidden through native Biome", (): void => {
    const directory: string = mkdtempSync(
      path.join(tmpdir(), CliFixture.prefix),
    );
    Effect.runSync(
      Effect.sync((): void => {
        const files: ReadonlyArray<string> = [
          CliFixture.nativeConfig,
          CliFixture.nativePolicy,
          CliFixture.nativeIgnore,
        ];
        for (const file of files) {
          const destination: string = path.join(directory, file);
          mkdirSync(path.dirname(destination), { recursive: true });
          copyFileSync(file, destination);
        }
        writeFileSync(
          path.join(directory, CliFixture.nativePath),
          CliFixture.nativeSource,
        );
        const executable: string = path.resolve(
          process.platform === CliFixture.windows
            ? CliFixture.nativeBinary + CliFixture.exe
            : CliFixture.nativeBinary,
        );
        const result: Bun.SyncSubprocess<"pipe", "pipe"> = Bun.spawnSync(
          [
            executable,
            CliFixture.command,
            CliFixture.noFormatter,
            CliFixture.noAssist,
            CliFixture.nativePath,
          ],
          {
            cwd: directory,
            stdout: CliFixture.pipe,
            stderr: CliFixture.pipe,
          },
        );
        expect(result.exitCode).toBe(CliFixture.violation);
        expect(result.stderr.toString()).toContain(CliFixture.nativeMessage);
      }).pipe(
        Effect.ensuring(
          Effect.sync((): void => {
            rmSync(directory, { recursive: true, force: true });
          }),
        ),
      ),
    );
  });
});
