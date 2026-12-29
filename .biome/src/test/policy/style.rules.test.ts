import { expect, test } from "bun:test";
import type { PolicyDiagnostic } from "#policy/main/policy/policy.types";
import { documentationRules } from "#policy/main/policy/documentation/documentation.rules";
import { inspectFixture } from "#policy/test/fixtures/analyze.utils";
import {
  type StyleFixture,
  StyleFixtureSetting,
  styleFixtures,
} from "#policy/test/fixtures/style.cases.constants";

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
