import path from "node:path";
import ts from "@typescript/typescript6";
import type {
  FilePolicy,
  PolicyDiagnostic,
  PolicyRule,
  RuleId,
  WorkspacePackage,
} from "#policy/main/policy/policy.types";
import { HarnessSetting } from "#policy/test/fixtures/runtime.constants";

/** Input text and the actual policy scope exercised by a regression case. */
interface SourceFixture {
  readonly source: string;
  readonly file?: string;
  readonly policy?: Partial<FilePolicy>;
  readonly workspaces?: ReadonlyArray<WorkspacePackage>;
  readonly additionalSources?: Readonly<Record<string, string>>;
}

const sourceCache: Map<string, ts.SourceFile> = new Map();

/**
 * Reports a dependency read error to TypeScript's compiler host consumer.
 *
 * @param {string} message - The diagnostic from the source loader.
 * @return {void} No value; the compiler receives the reported diagnostic.
 */
type SourceReadFailure = (message: string) => void;

/**
 * Runs real rules against a real compiler program containing fixture text.
 *
 * @param {ReadonlyArray<PolicyRule>} rules - Rules under regression testing.
 * @param {SourceFixture} fixture - Source text and deliberate scope overrides.
 * @return {ReadonlyArray<PolicyDiagnostic>} Actual reported violations.
 */
const inspectFixture = (
  rules: ReadonlyArray<PolicyRule>,
  fixture: SourceFixture,
): ReadonlyArray<PolicyDiagnostic> => {
  const rootDirectory: string = process.cwd();
  const relativePath: string = fixture.file ?? HarnessSetting.filename;
  const filename: string = path.join(rootDirectory, relativePath);
  const options: ts.CompilerOptions = {
    target: ts.ScriptTarget.ES2022,
    module: ts.ModuleKind.ESNext,
    moduleResolution: ts.ModuleResolutionKind.Bundler,
    jsx: ts.JsxEmit.Preserve,
    strict: true,
    skipLibCheck: true,
    types: [],
    baseUrl: rootDirectory,
  };
  const sourceFile: ts.SourceFile = ts.createSourceFile(
    filename,
    fixture.source,
    ts.ScriptTarget.Latest,
    true,
    relativePath.endsWith(HarnessSetting.jsxExtension)
      ? ts.ScriptKind.TSX
      : ts.ScriptKind.TS,
  );
  const host: ts.CompilerHost = ts.createCompilerHost(options);
  const delegate: ts.CompilerHost = ts.createCompilerHost(options);
  const virtualSources: ReadonlyMap<string, string> = new Map(
    Object.entries(fixture.additionalSources ?? {}).map(
      (entry: [string, string]): readonly [string, string] => [
        path.resolve(rootDirectory, entry[HarnessSetting.firstIndex]),
        entry[HarnessSetting.secondIndex],
      ],
    ),
  );
  /**
   * Resolves virtual fixture sources before consulting the real filesystem.
   *
   * @param {string} requested - The compiler-requested dependency filename.
   * @return {boolean} Whether the source is virtual or physically present.
   */
  const fileExists: ts.CompilerHost["fileExists"] = (
    requested: string,
  ): boolean =>
    path.resolve(requested) === filename ||
    virtualSources.has(path.resolve(requested)) ||
    delegate.fileExists(requested);
  host.fileExists = fileExists;
  /**
   * Makes directories containing virtual modules visible to the resolver.
   * @param {string} requested - The directory being resolved.
   * @return {boolean} Whether it exists on disk or in the fixture.
   */
  const directoryExists = (requested: string): boolean => {
    const directory: string = path.resolve(requested) + path.sep;
    return [...virtualSources.keys(), filename].some(
      (entry: string): boolean => entry.startsWith(directory),
    ) || (delegate.directoryExists?.(requested) ?? false);
  };
  host.directoryExists = directoryExists;
  /**
   * Implements TypeScript's nullable compiler-host source-loading contract.
   *
   * @param {string} requested - The dependency path requested by the compiler.
   * @param {ts.ScriptTarget | ts.CreateSourceFileOptions} languageVersion -
   * The parser options supplied by the real compiler.
   * @param {SourceReadFailure} onError - The optional compiler callback.
   * @param {boolean} shouldCreateNewSourceFile - Whether to bypass reuse.
   * @return {ts.SourceFile | undefined} The source or host-level absence.
   */
  const getSourceFile: ts.CompilerHost["getSourceFile"] = (
    requested: string,
    languageVersion: ts.ScriptTarget | ts.CreateSourceFileOptions,
    onError?: SourceReadFailure,
    shouldCreateNewSourceFile?: boolean,
  ): ts.SourceFile | undefined => {
    if (path.resolve(requested) === filename) return sourceFile;
    const virtualText: string | undefined = virtualSources.get(
      path.resolve(requested),
    );
    if (virtualSources.has(path.resolve(requested))) {
      return ts.createSourceFile(
        requested,
        virtualText ?? HarnessSetting.empty,
        languageVersion,
        true,
      );
    }
    const cached: ts.SourceFile | undefined = sourceCache.get(requested);
    if (cached) return cached;
    const loaded: ts.SourceFile | undefined = delegate.getSourceFile(
      requested,
      languageVersion,
      onError,
      shouldCreateNewSourceFile,
    );
    if (loaded) sourceCache.set(requested, loaded);
    return loaded;
  };
  host.getSourceFile = getSourceFile;
  const program: ts.Program = ts.createProgram([filename], options, host);
  const diagnostics: PolicyDiagnostic[] = [];
  /**
   * Collects the rule's real diagnostic at its one-based source location.
   *
   * @param {RuleId} rule - The identifier emitted by the production rule.
   * @param {number} start - The source offset emitted by the rule.
   * @param {number} _length - The range length, unused by these assertions.
   * @param {string} message - The diagnostic emitted by the rule.
   * @return {void} No value; the diagnostic is appended to the result.
   */
  const reportRange = (
    rule: RuleId,
    start: number,
    _length: number,
    message: string,
  ): void => {
    const position: ts.LineAndCharacter =
      sourceFile.getLineAndCharacterOfPosition(start);
    diagnostics.push({
      fingerprint: HarnessSetting.empty,
      file: relativePath,
      line: position.line + HarnessSetting.firstPosition,
      column: position.character + HarnessSetting.firstPosition,
      rule,
      message,
    });
  };
  /**
   * Collects a node's diagnostic using its original source location.
   *
   * @param {RuleId} id - The policy identifier reported by the rule.
   * @param {ts.Node} node - The original node carrying the violation.
   * @param {string} message - The production diagnostic explanation.
   * @return {void} No value; the diagnostic is appended to the result.
   */
  const report: (id: RuleId, node: ts.Node, message: string) => void = (
    id: RuleId,
    node: ts.Node,
    message: string,
  ): void =>
    reportRange(id, node.getStart(sourceFile), node.getWidth(), message);
  for (const rule of rules) {
    rule({
      sourceFile,
      checker: program.getTypeChecker(),
      relativePath,
      rootDirectory,
      filePolicy: {
        isTest: false,
        isBusiness: true,
        isRuntimeBoundary: false,
        isMigration: false,
        allowsLiterals: false,
        ...fixture.policy,
      },
      workspaces: fixture.workspaces ?? [],
      report,
      reportRange,
    });
  }
  return diagnostics;
};

export type { SourceFixture };
export { inspectFixture };
