import { existsSync, statSync } from "node:fs";
import path from "node:path";
import { PolicyCli, PolicyPath, PolicySetting } from "#policy/main/policy/policy.constants";

/**
 * Runs both independent linters even when one reports policy violations.
 *
 * @param {ReadonlyArray<string>} arguments_ - Native write flags and paths.
 * @return {number} Failure if either Biome or compiler-backed policy fails.
 */
const main = (arguments_: ReadonlyArray<string>): number => {
  const rootDirectory: string = path.resolve(
    import.meta.dir,
    PolicyCli.root,
  );
  const paths: string[] = arguments_.filter(
    (argument: string): boolean =>
      ![PolicyCli.write, PolicyCli.unsafe, PolicyCli.errorOnWarnings].some(
        (flag: string): boolean => argument === flag,
      ),
  );
  const binary: string = path.join(rootDirectory, PolicyCli.nativeBinary);
  const executable: string =
    process.platform === PolicyCli.windows
      ? binary + PolicyCli.executableSuffix
      : binary;
  const native: Bun.SyncSubprocess<"inherit", "inherit"> = Bun.spawnSync(
    [
      executable,
      PolicyCli.checkCommand,
      ...arguments_,
      ...(paths.length ? [] : [PolicySetting.rootExport]),
    ],
    {
      cwd: rootDirectory,
      stdout: PolicySetting.inherit,
      stderr: PolicySetting.inherit,
    },
  );
  const sources: string[] = paths.filter((input: string): boolean => {
    const absolute: string = path.resolve(rootDirectory, input);
    return PolicyPath.source.test(input) ||
      (existsSync(absolute) && statSync(absolute).isDirectory());
  });
  if (paths.length && !sources.length) return native.exitCode;
  const policy: Bun.SyncSubprocess<"inherit", "inherit"> = Bun.spawnSync(
    [
      process.execPath,
      PolicyCli.noEnv,
      path.join(rootDirectory, PolicyCli.checkEntry),
      PolicyCli.baseline,
      ...sources,
    ],
    {
      cwd: rootDirectory,
      stdout: PolicySetting.inherit,
      stderr: PolicySetting.inherit,
    },
  );
  return native.exitCode || policy.exitCode
    ? PolicySetting.failure
    : PolicySetting.success;
};

process.exitCode = main(process.argv.slice(PolicySetting.argvOffset));
