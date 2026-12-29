import { describe, expect, test } from "bun:test";
import type { PolicyDiagnostic, RuleId } from "#policy/main/policy/policy.types";
import { architectureRules } from "#policy/main/policy/architecture/architecture.rules";
import { inspectFixture } from "#policy/test/fixtures/analyze.utils";
import { architectureFixtures } from "#policy/test/fixtures/architecture.fixtures.constants";

describe("compiler-backed architecture policies", (): void => {
  for (const fixture of architectureFixtures) {
    test(fixture.name, (): void => {
      const diagnostics: ReadonlyArray<PolicyDiagnostic> = inspectFixture(
        architectureRules,
        fixture,
      );
      const actual: ReadonlyArray<RuleId> = diagnostics.map(
        (diagnostic: PolicyDiagnostic): RuleId => diagnostic.rule,
      );
      expect(actual).toEqual(fixture.expected);
    });
  }
});
