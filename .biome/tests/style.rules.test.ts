import { expect, test } from "bun:test";
import type { PolicyDiagnostic } from "#policy/policy.types";
import { documentationRules } from "#policy/rules/documentation.rules";
import { inspectFixture } from "#policy/tests/fixtures/analyze.utils";
import {
  type StyleFixture,
  StyleFixtureSetting,
  styleFixtures,
} from "#policy/tests/fixtures/style.cases.constants";

test.each([...styleFixtures])("$name", (fixture: StyleFixture): void => {
  const diagnostics: ReadonlyArray<PolicyDiagnostic> = inspectFixture(
    documentationRules,
    fixture,
  ).filter(
    (diagnostic: PolicyDiagnostic): boolean =>
      diagnostic.rule === StyleFixtureSetting.rule,
  );
  expect(
    diagnostics.map((diagnostic: PolicyDiagnostic): number => diagnostic.line),
  ).toEqual([...fixture.expected]);
});
