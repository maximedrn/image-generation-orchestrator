import { describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { Effect, identity } from "effect";
import {
  classifyFile,
  inspectSources,
  type PolicyScan,
} from "#policy/main/policy/policy.runtime";
import type { PolicyDiagnostic, WorkspacePackage } from "#policy/main/policy/policy.types";
import { ScopeFixture } from "#policy/test/fixtures/runtime.constants";
import { readWorkspaces } from "#policy/main/workspaces/workspace.source";

describe("approved policy scopes", (): void => {
  test("ignores framework-generated declarations beside owned sources", (): void => {
    const directory: string = mkdtempSync(
      path.join(tmpdir(), ScopeFixture.configPrefix),
    );
    const generated: string = path.join(
      directory,
      ScopeFixture.generatedFilename,
    );
    mkdirSync(path.dirname(generated), { recursive: true });
    writeFileSync(generated, ScopeFixture.aliasSource);
    writeFileSync(
      path.join(directory, ScopeFixture.sourceFilename),
      ScopeFixture.validSource,
    );
    writeFileSync(
      path.join(directory, ScopeFixture.configFilename),
      ScopeFixture.validConfig,
    );
    Effect.runSync(
      Effect.try({
        /**
         * Executes the guarded operation and captures its failure.
         * @return {void} The operation result.
         */
        try: (): void => {
          const scan: PolicyScan = inspectSources(directory, [
            ScopeFixture.sourceFilename,
            ScopeFixture.generatedFilename,
          ]);
          expect(scan.files).toBe(ScopeFixture.ownedFileCount);
          expect(scan.diagnostics).toEqual([]);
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
  });
  test("includes ambient roots from each owning compiler project", (): void => {
    const directory: string = mkdtempSync(
      path.join(tmpdir(), ScopeFixture.configPrefix),
    );
    writeFileSync(
      path.join(directory, ScopeFixture.configFilename),
      ScopeFixture.validConfig,
    );
    const fixtureCases: typeof ScopeFixture.aliasCases =
      ScopeFixture.aliasCases;
    for (const fixture of fixtureCases) {
      mkdirSync(path.dirname(path.join(directory, fixture.source)), {
        recursive: true,
      });
      writeFileSync(
        path.join(directory, fixture.source),
        ScopeFixture.ambientSource,
      );
      writeFileSync(
        path.join(directory, fixture.directory, ScopeFixture.ambientFilename),
        ScopeFixture.ambientOpen +
          fixture.definition +
          ScopeFixture.ambientClose,
      );
      writeFileSync(
        path.join(directory, fixture.config),
        ScopeFixture.aliasConfig,
      );
      writeFileSync(
        path.join(directory, fixture.directory, ScopeFixture.packageFilename),
        fixture.manifest,
      );
    }
    Effect.runSync(
      Effect.try({
        /**
         * Executes the guarded operation and captures its failure.
         * @return {void} The operation result.
         */
        try: (): void => {
          const inputs: ReadonlyArray<string> = fixtureCases.map(
            (fixture: (typeof ScopeFixture.aliasCases)[number]): string =>
              fixture.source,
          );
          expect(
            inspectSources(directory, inputs)
              .diagnostics.filter(
                (diagnostic: PolicyDiagnostic): boolean =>
                  diagnostic.rule === ScopeFixture.aliasRule,
              )
              .map((diagnostic: PolicyDiagnostic): string => diagnostic.file),
          ).toEqual([...ScopeFixture.aliasExpected]);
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
  });
  test("resolves the same private alias in each owning compiler project", (): void => {
    const directory: string = mkdtempSync(
      path.join(tmpdir(), ScopeFixture.configPrefix),
    );
    writeFileSync(
      path.join(directory, ScopeFixture.configFilename),
      ScopeFixture.validConfig,
    );
    const fixtureCases: typeof ScopeFixture.aliasCases =
      ScopeFixture.aliasCases;
    for (const fixture of fixtureCases) {
      mkdirSync(path.dirname(path.join(directory, fixture.source)), {
        recursive: true,
      });
      writeFileSync(
        path.join(directory, fixture.source),
        ScopeFixture.aliasSource,
      );
      writeFileSync(path.join(directory, fixture.contract), fixture.definition);
      writeFileSync(
        path.join(directory, fixture.config),
        ScopeFixture.aliasConfig,
      );
      writeFileSync(
        path.join(directory, fixture.directory, ScopeFixture.packageFilename),
        fixture.manifest,
      );
    }
    Effect.runSync(
      Effect.try({
        /**
         * Executes the guarded operation and captures its failure.
         * @return {void} The operation result.
         */
        try: (): void => {
          const inputs: ReadonlyArray<string> = ScopeFixture.aliasCases.map(
            (fixture: (typeof ScopeFixture.aliasCases)[number]): string =>
              fixture.source,
          );
          expect(
            inspectSources(directory, inputs)
              .diagnostics.filter(
                (diagnostic: PolicyDiagnostic): boolean =>
                  diagnostic.rule === ScopeFixture.aliasRule,
              )
              .map((diagnostic: PolicyDiagnostic): string => diagnostic.file),
          ).toEqual([...ScopeFixture.aliasExpected]);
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
  });
  test("keeps null and empty exports blocked beside public patterns", (): void => {
    const directory: string = mkdtempSync(
      path.join(tmpdir(), ScopeFixture.configPrefix),
    );
    const workspace: string = path.join(
      directory,
      ScopeFixture.workspaceFolder,
    );
    mkdirSync(workspace, { recursive: true });
    writeFileSync(
      path.join(directory, ScopeFixture.configFilename),
      ScopeFixture.validConfig,
    );
    writeFileSync(
      path.join(workspace, ScopeFixture.packageFilename),
      ScopeFixture.exportManifest,
    );
    Effect.runSync(
      Effect.try({
        /**
         * Executes the guarded operation and captures its failure.
         * @return {void} The operation result.
         */
        try: (): void => {
          const packages: ReadonlyArray<WorkspacePackage> =
            readWorkspaces(directory);
          expect(packages[ScopeFixture.firstIndex]?.publicExports).toEqual(
            ScopeFixture.publicNames,
          );
          expect(packages[ScopeFixture.firstIndex]?.blockedExports).toEqual(
            ScopeFixture.blockedNames,
          );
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
  });

  test("rejects valid JSON containing an invalid compiler option", (): void => {
    const directory: string = mkdtempSync(
      path.join(tmpdir(), ScopeFixture.configPrefix),
    );
    writeFileSync(
      path.join(directory, ScopeFixture.configFilename),
      ScopeFixture.invalidConfig,
    );
    writeFileSync(
      path.join(directory, ScopeFixture.sourceFilename),
      ScopeFixture.validSource,
    );
    Effect.runSync(
      Effect.try({
        /**
         * Executes the guarded operation and captures its failure.
         * @return {void} The operation result.
         */
        try: (): void => {
          expect((): void => {
            inspectSources(directory, [ScopeFixture.sourceFilename]);
          }).toThrow(ScopeFixture.configError);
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
  });

  test("keeps raw SQL permission inside the migration engine", (): void => {
    expect(classifyFile(ScopeFixture.migration).isMigration).toBeTrue();
    expect(classifyFile(ScopeFixture.ordinaryDatabase).isMigration).toBeFalse();
  });

  test("distinguishes business code from an external gateway", (): void => {
    expect(classifyFile(ScopeFixture.business).isBusiness).toBeTrue();
    expect(classifyFile(ScopeFixture.adapter).isBusiness).toBeFalse();
  });

  test("recognizes TSX tests without granting literal exemptions", (): void => {
    expect(classifyFile(ScopeFixture.jsxTest).isTest).toBeTrue();
    expect(classifyFile(ScopeFixture.jsxTest).allowsLiterals).toBeFalse();
  });

  test("permits declarations while retaining ordinary policy checks", (): void => {
    expect(classifyFile(ScopeFixture.constants).allowsLiterals).toBeTrue();
    expect(classifyFile(ScopeFixture.ordinary).allowsLiterals).toBeFalse();
  });

  test("does not treat all UI functions as Effect entry points", (): void => {
    expect(classifyFile(ScopeFixture.uiOrdinary).isRuntimeBoundary).toBeFalse();
    expect(classifyFile(ScopeFixture.nativeEntry).isRuntimeBoundary).toBeTrue();
    expect(classifyFile(ScopeFixture.test).isRuntimeBoundary).toBeTrue();
  });
});
