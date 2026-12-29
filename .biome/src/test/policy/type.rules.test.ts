import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import type { PolicyDiagnostic } from "#policy/main/policy/policy.types";
import { typeRules } from "#policy/main/policy/types/type.rules";
import { inspectFixture } from "#policy/test/fixtures/analyze.utils";
import {
  type TypePolicyCase,
  typeFixtureSettings,
  typePolicyCases,
} from "#policy/test/fixtures/type.cases.constants";

const additionalSources: Readonly<Record<string, string>> = {
  [typeFixtureSettings.frameworkContractFile]:
    typeFixtureSettings.frameworkContractSource,
  [typeFixtureSettings.literalContractFile]:
    typeFixtureSettings.literalContractSource,
  [typeFixtureSettings.modelContractFile]:
    typeFixtureSettings.modelContractSource,
  [typeFixtureSettings.voidContractFile]:
    typeFixtureSettings.voidContractSource,
  [typeFixtureSettings.dependencyFile]: readFileSync(
    new URL(typeFixtureSettings.dependencyText, import.meta.url),
    typeFixtureSettings.encoding,
  ),
};

describe(typeFixtureSettings.title, (): void => {
  typePolicyCases.forEach((fixture: TypePolicyCase): void => {
    test(fixture.name, (): void => {
      const diagnostics: ReadonlyArray<PolicyDiagnostic> = inspectFixture(
        typeRules,
        {
          source: fixture.source,
          file: fixture.file ?? typeFixtureSettings.defaultFile,
          additionalSources,
          policy: fixture.policy ?? {},
        },
      );
      const lines: ReadonlyArray<number> = diagnostics
        .filter(
          (diagnostic: PolicyDiagnostic): boolean =>
            diagnostic.rule === fixture.rule,
        )
        .map((diagnostic: PolicyDiagnostic): number => diagnostic.line);
      expect(lines).toEqual(fixture.lines);
    });
  });
});
