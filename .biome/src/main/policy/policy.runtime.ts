import { existsSync, statSync } from "node:fs";
import path from "node:path";
import ts from "@typescript/typescript6";
import { PolicyCli, PolicyPath, PolicySetting } from "#policy/main/policy/policy.constants";
import type {
  FilePolicy,
  PolicyDiagnostic,
  PolicyRule,
  RuleContext,
  RuleId,
  WorkspacePackage,
} from "#policy/main/policy/policy.types";
import { architectureRules } from "#policy/main/policy/architecture/architecture.rules";
import { documentationRules } from "#policy/main/policy/documentation/documentation.rules";
import { typeRules } from "#policy/main/policy/types/type.rules";
import { readWorkspaces } from "#policy/main/workspaces/workspace.source";

/** Configuration input returned by the TypeScript configuration reader. */
interface CompilerConfigRead {
  readonly config?: unknown;
  readonly error?: ts.Diagnostic;
}

/** Resolved compiler options and ambient roots owned by one project. */
interface CompilerProject {
  readonly options: ts.CompilerOptions;
  readonly files: ReadonlyArray<string>;
}

/** A completed policy scan, including violations and the files inspected. */
interface PolicyScan {
  readonly files: number;
  readonly diagnostics: ReadonlyArray<PolicyDiagnostic>;
}

/**
 * Classifies explicit policy exceptions without exempting an entire UI tree.
 *
 * @param {string} relativePath - The repository-relative source filename.
 * @return {FilePolicy} The test, business, boundary, and declaration flags.
 */
const classifyFile = (relativePath: string): FilePolicy => {
  const filename: string = relativePath
    .split(path.sep)
    .join(PolicySetting.slash);
  const isTest: boolean = PolicyPath.test.test(filename);
  const isAdapter: boolean = PolicyPath.adapter.test(filename);
  const isMigration: boolean = PolicyPath.migration.test(filename);
  return {
    isTest,
    isMigration,
    isBusiness: PolicyPath.business.test(filename) && !isAdapter && !isTest,
    isRuntimeBoundary:
      isTest ||
      isMigration ||
      isAdapter ||
      PolicyPath.runtime.test(filename) ||
      PolicyPath.nextEntry.test(filename) ||
      PolicyPath.uiBridge.test(filename) ||
      PolicyPath.toolEntry.test(filename),
    allowsLiterals: PolicyPath.declarations.test(filename),
  };
};

/**
 * Lists real TypeScript inputs while respecting the repository ignore rules.
 *
 * @param {string} rootDirectory - The repository root used for discovery.
 * @param {ReadonlyArray<string>} inputs - Files/directories, empty for all.
 * @return {ReadonlyArray<string>} Sorted absolute source paths to inspect.
 */
const sourceFiles = (
  rootDirectory: string,
  inputs: ReadonlyArray<string>,
): string[] => {
  const selected: string[] = [];
  const directories: string[] = [];
  for (const input of inputs) {
    const absolute: string = path.resolve(rootDirectory, input);
    if (!existsSync(absolute)) {
      throw new Error(
        [PolicyCli.missingInput, input].join(PolicySetting.space),
      );
    }
    if (statSync(absolute).isDirectory()) directories.push(absolute);
    else if (PolicyPath.source.test(absolute)) selected.push(absolute);
    else
      throw new Error(
        [PolicyCli.invalidInput, input].join(PolicySetting.space),
      );
  }
  if (!inputs.length) directories.push(rootDirectory);
  if (directories.length) {
    const result: Bun.SyncSubprocess<"pipe", "pipe"> = Bun.spawnSync(
      [...PolicySetting.sourceListing, ...directories],
      {
        cwd: rootDirectory,
        stdout: PolicySetting.pipe,
        stderr: PolicySetting.pipe,
      },
    );
    if (result.exitCode > PolicySetting.failure) {
      throw new Error(result.stderr.toString());
    }
    selected.push(
      ...result.stdout
        .toString()
        .split(PolicySetting.newline)
        .filter((filename: string): boolean => Boolean(filename)),
    );
  }
  return [...new Set(selected)]
    .map((filename: string): string => path.resolve(rootDirectory, filename))
    .filter(
      (filename: string): boolean =>
        !PolicyPath.ignored.test(
          path.relative(rootDirectory, filename).split(path.sep).join(PolicySetting.slash),
        ),
    )
    .sort();
};

/**
 * Builds compiler options using local configuration without reading env files.
 *
 * @param {string} rootDirectory - The repository root containing tsconfig.
 * @param {string} filename - The owning project or shared configuration path.
 * @return {CompilerProject} The project's options and ambient source roots.
 */
const compilerProject = (
  rootDirectory: string,
  filename: string = path.join(rootDirectory, PolicySetting.compilerConfig),
): CompilerProject => {
  const read: CompilerConfigRead = ts.readConfigFile(filename, ts.sys.readFile);
  if (read.error || !read.config) {
    throw new Error(
      [PolicyCli.invalidCompilerConfig, filename].join(PolicySetting.space),
    );
  }
  const parsed: ts.ParsedCommandLine = ts.parseJsonConfigFileContent(
    read.config,
    ts.sys,
    path.dirname(filename),
  );
  if (parsed.errors.length) {
    throw new Error(
      [PolicyCli.invalidCompilerConfig, filename].join(PolicySetting.space),
    );
  }
  return {
    files: parsed.fileNames,
    options: {
      ...parsed.options,
      target: ts.ScriptTarget.ES2022,
      module: ts.ModuleKind.ESNext,
      moduleResolution: ts.ModuleResolutionKind.Bundler,
      jsx: ts.JsxEmit.Preserve,
      skipLibCheck: true,
      types: parsed.options.types ?? [...PolicySetting.compilerTypes],
      noEmit: true,
    },
  };
};

/**
 * Finds the configuration that owns a source file's actual import aliases.
 *
 * @param {string} filename - The absolute source path selected for analysis.
 * @param {string} rootDirectory - The repository boundary for upward lookup.
 * @return {string} The nearest project configuration or shared root fallback.
 */
const sourceConfig = (filename: string, rootDirectory: string): string => {
  let directory: string = path.dirname(filename);
  while (directory !== rootDirectory && directory !== path.dirname(directory)) {
    const config: string = path.join(directory, PolicySetting.projectConfig);
    if (existsSync(config)) return config;
    directory = path.dirname(directory);
  }
  return path.join(rootDirectory, PolicySetting.compilerConfig);
};

/**
 * Executes rules with each source file's owning TypeScript configuration.
 *
 * @param {string} rootDirectory - The repository root for files and metadata.
 * @param {ReadonlyArray<string>} inputs - Explicit paths or an empty full scan.
 * @return {PolicyScan} Source coverage and all unsuppressed policy violations.
 */
const inspectSources = (
  rootDirectory: string,
  inputs: ReadonlyArray<string>,
): PolicyScan => {
  const files: string[] = sourceFiles(rootDirectory, inputs);
  if (!files.length) throw new Error(PolicyCli.emptyInput);
  compilerProject(rootDirectory);
  const workspaces: ReadonlyArray<WorkspacePackage> =
    readWorkspaces(rootDirectory);
  const rules: ReadonlyArray<PolicyRule> = [
    ...typeRules,
    ...architectureRules,
    ...documentationRules,
  ];
  const diagnostics: PolicyDiagnostic[] = [];
  const projects: Map<string, string[]> = new Map();
  for (const filename of files) {
    const config: string = sourceConfig(filename, rootDirectory);
    const selected: string[] = projects.get(config) ?? [];
    selected.push(filename);
    projects.set(config, selected);
  }
  for (const configEntry of projects) {
    const project: CompilerProject = compilerProject(
      rootDirectory,
      configEntry[PolicySetting.firstIndex],
    );
    const roots: ReadonlyArray<string> = [
      ...new Set([...configEntry[PolicySetting.secondIndex], ...project.files]),
    ];
    const program: ts.Program = ts.createProgram([...roots], project.options);
    const checker: ts.TypeChecker = program.getTypeChecker();
    const selectedFiles: ReadonlyArray<string> =
      configEntry[PolicySetting.secondIndex];
    for (const filename of selectedFiles) {
      const sourceFile: ts.SourceFile | undefined =
        program.getSourceFile(filename);
      if (!sourceFile) {
        throw new Error(
          [PolicyCli.missingCompilerSource, filename].join(PolicySetting.space),
        );
      }
      if (program.getSyntacticDiagnostics(sourceFile).length) {
        throw new Error(
          [PolicyCli.invalidSyntax, filename].join(PolicySetting.space),
        );
      }
      const relativePath: string = path.relative(rootDirectory, filename)
        .split(path.sep)
        .join(PolicySetting.slash);
      /**
       * Stores an exact source location for a rule's reported violation.
       *
       * @param {RuleId} rule - The policy identifier reported by the rule.
       * @param {number} start - The source offset of the violation.
       * @param {number} _length - Highlight width, reserved for editor
       * reporters.
       * @param {string} message - The developer-facing explanation.
       * @return {void} No value; the diagnostic is appended to the scan.
       */
      const reportRange = (
        rule: RuleId,
        start: number,
        _length: number,
        message: string,
      ): void => {
        const position: ts.LineAndCharacter =
          sourceFile.getLineAndCharacterOfPosition(start);
        const lineStart: number = start - position.character;
        const sourceLine: string = sourceFile.text
          .slice(lineStart)
          .split(PolicySetting.newline, PolicySetting.firstPosition)
          .join(PolicySetting.empty)
          .trim();
        const fingerprint: string = new Bun.CryptoHasher(PolicySetting.fingerprintAlgorithm)
          .update(JSON.stringify([relativePath, rule, message, sourceLine]))
          .digest(PolicySetting.fingerprintEncoding);
        diagnostics.push({
          fingerprint,
          file: relativePath,
          line: position.line + PolicySetting.firstPosition,
          column: position.character + PolicySetting.firstPosition,
          rule,
          message,
        });
      };
      /**
       * Collects a node diagnostic at the original source location.
       *
       * @param {RuleId} id - The stable policy identifier.
       * @param {ts.Node} node - The source node with the violation.
       * @param {string} message - The explanation supplied by the rule.
       * @return {void} No value; the diagnostic is collected by the runner.
       */
      const report: RuleContext["report"] = (
        id: RuleId,
        node: ts.Node,
        message: string,
      ): void =>
        reportRange(id, node.getStart(sourceFile), node.getWidth(), message);
      const context: RuleContext = {
        sourceFile,
        checker,
        relativePath,
        rootDirectory,
        workspaces,
        filePolicy: classifyFile(relativePath),
        report,
        reportRange,
      };
      for (const rule of rules) rule(context);
    }
  }
  diagnostics.sort(
    (left: PolicyDiagnostic, right: PolicyDiagnostic): number =>
      left.file.localeCompare(right.file) ||
      left.line - right.line ||
      left.column - right.column ||
      left.rule.localeCompare(right.rule),
  );
  return { files: files.length, diagnostics };
};

export type { PolicyScan };
export { classifyFile, inspectSources };
