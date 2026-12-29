import path from "node:path";
import { Effect, identity } from "effect";
import { PolicyCli, PolicySetting } from "#policy/main/policy/policy.constants";
import { enforceBaseline } from "#policy/main/policy/baseline/policy-baseline";
import { inspectSources, type PolicyScan } from "#policy/main/policy/policy.runtime";

/**
 * Runs the policy scan and emits diagnostics without changing source files.
 *
 * @param {ReadonlyArray<string>} arguments_ - Paths and optional JSON output.
 * @return {number} Zero for clean input, one for violations, two for errors.
 */
const main = (arguments_: ReadonlyArray<string>): number => {
  const rootDirectory: string = path.resolve(
    import.meta.dir,
    PolicyCli.root,
  );
  const json: boolean = arguments_.includes(PolicyCli.json);
  const baseline: boolean = arguments_.includes(PolicyCli.baseline);
  const inputs: string[] = arguments_.filter(
    (argument: string): boolean =>
      argument !== PolicyCli.json && argument !== PolicyCli.baseline,
  );
  const inspected: PolicyScan = inspectSources(rootDirectory, inputs);
  const scan: PolicyScan = baseline ? enforceBaseline(inspected) : inspected;
  const counts: Record<string, number> = {};
  for (const diagnostic of scan.diagnostics) {
    counts[diagnostic.rule] =
      (counts[diagnostic.rule] ?? PolicySetting.zero) +
      PolicySetting.firstPosition;
  }
  if (json) {
    process.stdout.write(
      [JSON.stringify({ ...scan, counts }), PolicySetting.newline].join(
        PolicySetting.empty,
      ),
    );
  } else {
    for (const diagnostic of scan.diagnostics.slice(
      PolicySetting.zero,
      PolicySetting.maxDiagnostics,
    )) {
      console.error(
        [
          [diagnostic.file, diagnostic.line, diagnostic.column].join(
            PolicySetting.colon,
          ),
          diagnostic.rule,
          diagnostic.message,
        ].join(PolicySetting.space),
      );
    }
    if (scan.diagnostics.length > PolicySetting.maxDiagnostics) {
      console.error(PolicyCli.omitted);
    }
    console.log(
      [
        PolicyCli.summary,
        scan.files,
        PolicyCli.filesSummary,
        scan.diagnostics.length,
        PolicyCli.violationsSummary,
      ].join(PolicySetting.empty),
    );
    for (const ruleEntry of Object.entries(counts)) {
      console.log(
        [
          ruleEntry[PolicySetting.firstIndex],
          ruleEntry[PolicySetting.secondIndex],
        ].join(PolicySetting.countSeparator),
      );
    }
  }
  return scan.diagnostics.length
    ? PolicySetting.failure
    : PolicySetting.success;
};

Effect.runSync(
  Effect.try({
    /**
     * Executes the guarded operation and captures its failure.
     * @return {void} The operation result.
     */
    try: (): void => {
      process.exitCode = main(process.argv.slice(PolicySetting.argvOffset));
    },
    /**
     * Retains the original failure in the typed error channel.
     * @param {A} a - The original operation failure.
     * @return {A} The same failure value.
     */
    catch: identity,
  }).pipe(
    Effect.catchAll((failure: unknown): Effect.Effect<void> => Effect.sync((): void => {
      console.error(PolicyCli.configError, failure);
      process.exitCode = PolicySetting.configurationFailure;
    })),
  ),
);
