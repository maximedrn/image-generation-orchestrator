import { type Dirent, existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import ts from "@typescript/typescript6";
import {
  ManifestKey,
  PolicyCli,
  PolicySetting,
} from "#policy/main/policy/policy.constants";
import type { WorkspacePackage } from "#policy/main/policy/policy.types";

/**
 * Reads JSON as a syntax tree without trusting an untyped parsed object.
 *
 * @param {string} filename - The manifest or compiler configuration path.
 * @return {ts.ObjectLiteralExpression} The validated JSON object syntax.
 */
const jsonObject = (filename: string): ts.ObjectLiteralExpression => {
  const text: string = readFileSync(filename, PolicySetting.encoding);
  const decoded: unknown = JSON.parse(text);
  const source: ts.JsonSourceFile = ts.parseJsonText(filename, text);
  const statement: ts.JsonObjectExpressionStatement | undefined =
    source.statements[PolicySetting.firstIndex];
  if (
    !decoded ||
    !statement ||
    !ts.isObjectLiteralExpression(statement.expression)
  ) {
    throw new Error(
      [PolicyCli.malformedJson, filename].join(PolicySetting.space),
    );
  }
  return statement.expression;
};

/**
 * Selects property values by name from a compiler-validated JSON object.
 *
 * @param {ts.ObjectLiteralExpression} object - The JSON object to inspect.
 * @param {string} name - The requested property name.
 * @return {ReadonlyArray<ts.Expression>} Matching values, empty when absent.
 */
const propertyValues = (
  object: ts.ObjectLiteralExpression,
  name: string,
): ReadonlyArray<ts.Expression> =>
  object.properties.flatMap(
    (property: ts.ObjectLiteralElementLike): ts.Expression[] => {
      if (!ts.isPropertyAssignment(property)) return [];
      if (
        (ts.isStringLiteral(property.name) || ts.isIdentifier(property.name)) &&
        property.name.text === name
      ) {
        return [property.initializer];
      }
      return [];
    },
  );

/**
 * Extracts only string values from JSON syntax nodes.
 *
 * @param {ReadonlyArray<ts.Expression>} values - Candidate syntax values.
 * @return {ReadonlyArray<string>} The literal string contents.
 */
const stringValues = (values: ReadonlyArray<ts.Expression>): string[] =>
  values.flatMap((value: ts.Expression): string[] =>
    ts.isStringLiteral(value) ? [value.text] : [],
  );

/** A manifest export name together with its actual target availability. */
interface ExportEntry {
  readonly name: string;
  readonly allowed: boolean;
}

/**
 * Checks conditional/fallback export values without treating null as public.
 *
 * @param {ts.Expression} value - The package export target syntax.
 * @return {boolean} Whether at least one usable target is declared.
 */
const hasExportTarget = (value: ts.Expression): boolean => {
  if (ts.isStringLiteral(value)) return Boolean(value.text);
  if (ts.isArrayLiteralExpression(value)) {
    return value.elements.some(hasExportTarget);
  }
  if (ts.isObjectLiteralExpression(value)) {
    return value.properties.some(
      (property: ts.ObjectLiteralElementLike): boolean =>
        ts.isPropertyAssignment(property) &&
        hasExportTarget(property.initializer),
    );
  }
  return false;
};

/**
 * Reads public and explicitly blocked subpaths from manifest export syntax.
 *
 * @param {ts.ObjectLiteralExpression} manifest - The package manifest syntax.
 * @return {ReadonlyArray<ExportEntry>} Named targets and their availability.
 */
const exportEntries = (
  manifest: ts.ObjectLiteralExpression,
): ReadonlyArray<ExportEntry> => {
  const value: ts.Expression | undefined = propertyValues(
    manifest,
    ManifestKey.exports,
  )[PolicySetting.firstIndex];
  if (!value) return [];
  if (ts.isObjectLiteralExpression(value)) {
    const entries: ExportEntry[] = value.properties.flatMap(
      (property: ts.ObjectLiteralElementLike): ExportEntry[] =>
        ts.isPropertyAssignment(property) && ts.isStringLiteral(property.name)
          ? [
              {
                name: property.name.text,
                allowed: hasExportTarget(property.initializer),
              },
            ]
          : [],
    );
    if (
      entries.some((entry: ExportEntry): boolean =>
        entry.name.startsWith(PolicySetting.rootExport),
      )
    ) {
      return entries.filter((entry: ExportEntry): boolean =>
        entry.name.startsWith(PolicySetting.rootExport),
      );
    }
  }
  return [{ name: PolicySetting.rootExport, allowed: hasExportTarget(value) }];
};

/**
 * Resolves private compiler aliases to their source directories.
 *
 * @param {string} rootDirectory - The repository root containing tsconfig.
 * @return {ReadonlyArray<readonly [string, string]>} Prefix/directory pairs.
 */
const privateAliases = (
  rootDirectory: string,
): ReadonlyArray<readonly [string, string]> => {
  const config: ts.ObjectLiteralExpression = jsonObject(
    path.join(rootDirectory, PolicySetting.compilerConfig),
  );
  return propertyValues(config, ManifestKey.compilerOptions).flatMap(
    (options: ts.Expression): Array<readonly [string, string]> => {
      if (!ts.isObjectLiteralExpression(options)) return [];
      return propertyValues(options, ManifestKey.paths).flatMap(
        (paths: ts.Expression): Array<readonly [string, string]> => {
          if (!ts.isObjectLiteralExpression(paths)) return [];
          return paths.properties.flatMap(
            (
              property: ts.ObjectLiteralElementLike,
            ): Array<readonly [string, string]> => {
              if (
                !ts.isPropertyAssignment(property) ||
                !ts.isStringLiteral(property.name) ||
                !ts.isArrayLiteralExpression(property.initializer)
              ) {
                return [];
              }
              const prefix: string = property.name.text.replace(
                /\*$/,
                PolicySetting.empty,
              );
              return stringValues(property.initializer.elements).map(
                (target: string): readonly [string, string] => [
                  prefix,
                  path.resolve(
                    rootDirectory,
                    target.replace(/\*$/, PolicySetting.empty),
                  ),
                ],
              );
            },
          );
        },
      );
    },
  );
};

/**
 * Reads workspace public contracts and source aliases from local files.
 *
 * @param {string} rootDirectory - The repository root to inspect.
 * @return {ReadonlyArray<WorkspacePackage>} Actual workspace import policies.
 */
const readWorkspaces = (rootDirectory: string): WorkspacePackage[] => {
  const aliases: ReadonlyArray<readonly [string, string]> =
    privateAliases(rootDirectory);
  return PolicySetting.rootFolders.flatMap(
    (folder: string): WorkspacePackage[] => {
      const directory: string = path.join(rootDirectory, folder);
      if (!existsSync(directory)) return [];
      const entries: Dirent[] = readdirSync(directory, { withFileTypes: true });
      return entries.flatMap((entry: Dirent): WorkspacePackage[] => {
        const workspace: string = path.join(directory, entry.name);
        const filename: string = path.join(
          workspace,
          PolicySetting.workspaceManifest,
        );
        if (!entry.isDirectory() || !existsSync(filename)) return [];
        const manifest: ts.ObjectLiteralExpression = jsonObject(filename);
        const name: string | undefined = stringValues(
          propertyValues(manifest, ManifestKey.name),
        )[PolicySetting.firstIndex];
        if (!name)
          throw new Error(
            [PolicyCli.unnamedWorkspace, filename].join(PolicySetting.space),
          );
        return [
          {
            name,
            directory: workspace,
            publicExports: exportEntries(manifest)
              .filter((entry: ExportEntry): boolean => entry.allowed)
              .map((entry: ExportEntry): string => entry.name),
            blockedExports: exportEntries(manifest)
              .filter((entry: ExportEntry): boolean => !entry.allowed)
              .map((entry: ExportEntry): string => entry.name),
            privateAliases: aliases
              .filter((alias: readonly [string, string]): boolean =>
                alias[PolicySetting.secondIndex].startsWith(
                  workspace + path.sep,
                ),
              )
              .map(
                (alias: readonly [string, string]): string =>
                  alias[PolicySetting.firstIndex],
              ),
          },
        ];
      });
    },
  );
};

export { readWorkspaces };
