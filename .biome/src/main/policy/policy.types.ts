import type ts from "@typescript/typescript6";
import type { PolicyRuleId } from "#policy/main/policy/policy.constants";

/** Stable identifiers exposed by the policy CLI and its regression fixtures. */
type RuleId = (typeof PolicyRuleId)[keyof typeof PolicyRuleId];

/** A source violation, with one-based positions suitable for editor links. */
interface PolicyDiagnostic {
  readonly fingerprint: string;
  readonly file: string;
  readonly line: number;
  readonly column: number;
  readonly rule: RuleId;
  readonly message: string;
}

/** Workspace metadata read from the actual package manifests and aliases. */
interface WorkspacePackage {
  readonly name: string;
  readonly directory: string;
  readonly publicExports: ReadonlyArray<string>;
  readonly blockedExports?: ReadonlyArray<string>;
  readonly privateAliases: ReadonlyArray<string>;
}

/** Explicit path categories implementing the approved policy exceptions. */
interface FilePolicy {
  readonly isTest: boolean;
  readonly isBusiness: boolean;
  readonly isRuntimeBoundary: boolean;
  readonly isMigration: boolean;
  readonly allowsLiterals: boolean;
}

/** Compiler-backed source input shared by independently tested rule groups. */
interface RuleContext {
  readonly sourceFile: ts.SourceFile;
  readonly checker: ts.TypeChecker;
  readonly relativePath: string;
  readonly rootDirectory: string;
  readonly filePolicy: FilePolicy;
  readonly workspaces: ReadonlyArray<WorkspacePackage>;
  /**
   * Reports a violation at a source node without modifying the source.
   *
   * @param {RuleId} rule - The stable policy identifier.
   * @param {ts.Node} node - The source node containing the violation.
   * @param {string} message - The explanation shown to the developer.
   * @return {void} No value; the diagnostic is collected by the runner.
   */
  readonly report: (rule: RuleId, node: ts.Node, message: string) => void;
  /**
   * Reports trivia such as a comment using its exact source offset.
   *
   * @param {RuleId} rule - The stable policy identifier.
   * @param {number} start - The zero-based source character offset.
   * @param {number} length - The highlighted source character count.
   * @param {string} message - The explanation shown to the developer.
   * @return {void} No value; the diagnostic is collected by the runner.
   */
  readonly reportRange: (
    rule: RuleId,
    start: number,
    length: number,
    message: string,
  ) => void;
}

/**
 * Inspects one compiler-backed source file for a related group of rules.
 *
 * @param {RuleContext} context - Source, compiler, metadata, and diagnostics.
 * @return {void} No value; violations are reported through the context.
 */
type PolicyRule = (context: RuleContext) => void;

export type {
  FilePolicy,
  PolicyDiagnostic,
  PolicyRule,
  RuleContext,
  RuleId,
  WorkspacePackage,
};
