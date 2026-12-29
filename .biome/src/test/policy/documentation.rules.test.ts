import { expect, test } from "bun:test";
import type { PolicyDiagnostic } from "#policy/main/policy/policy.types";
import { documentationRules } from "#policy/main/policy/documentation/documentation.rules";
import { inspectFixture } from "#policy/test/fixtures/analyze.utils";
import type {
  DocumentationAssertion,
  DocumentationCase,
  ExpectedDocumentationPosition,
} from "#policy/test/fixtures/documentation.cases.constants";
import {
  documentationCasePattern,
  documentationCases,
  documentationLineMode,
} from "#policy/test/fixtures/documentation.cases.constants";

test.each([...documentationCases])(
  documentationCasePattern,
  (fixtureCase: DocumentationCase): void => {
    fixtureCase.assertions.forEach(
      (assertion: DocumentationAssertion): void => {
        const diagnostics: ReadonlyArray<PolicyDiagnostic> = inspectFixture(
          documentationRules,
          assertion.fixture,
        ).filter(
          (diagnostic: PolicyDiagnostic): boolean =>
            diagnostic.rule === assertion.rule,
        );
        if (assertion.mode === documentationLineMode) {
          expect(
            diagnostics.map(
              (diagnostic: PolicyDiagnostic): number => diagnostic.line,
            ),
          ).toEqual([...assertion.expected]);
          return;
        }
        expect(
          diagnostics.map(
            (diagnostic: PolicyDiagnostic): ExpectedDocumentationPosition => ({
              file: diagnostic.file,
              line: diagnostic.line,
              column: diagnostic.column,
              rule: diagnostic.rule,
            }),
          ),
        ).toEqual([...assertion.expected]);
      },
    );
  },
);
