import { readFileSync } from "node:fs";
import path from "node:path";
import { Schema } from "effect";
import { PolicySetting } from "#policy/main/policy/policy.constants";
import type { PolicyScan } from "#policy/main/policy/policy.runtime";
import type { PolicyDiagnostic } from "#policy/main/policy/policy.types";

/** Fingerprints of the violations present when the policy was adopted. */
const BaselineSchema = Schema.parseJson(Schema.Array(Schema.String));

/**
 * Consumes inherited diagnostics once and reports all additional violations.
 *
 * @param {PolicyScan} scan - Full compiler-backed scan.
 * @return {PolicyScan} Scan containing only unrecognized violations.
 */
const enforceBaseline = (scan: PolicyScan): PolicyScan => {
  const inherited: readonly string[] = Schema.decodeUnknownSync(BaselineSchema)(
    readFileSync(
      path.join(import.meta.dir, PolicySetting.baselineFile),
      PolicySetting.encoding,
    ),
  );
  const remaining: Map<string, number> = new Map();
  for (const fingerprint of inherited) {
    remaining.set(
      fingerprint,
      (remaining.get(fingerprint) ?? PolicySetting.zero) +
        PolicySetting.firstPosition,
    );
  }
  const diagnostics: readonly PolicyDiagnostic[] = scan.diagnostics.filter(
    (diagnostic: PolicyDiagnostic): boolean => {
      const count: number =
        remaining.get(diagnostic.fingerprint) ?? PolicySetting.zero;
      if (count === PolicySetting.zero) return true;
      remaining.set(diagnostic.fingerprint, count - PolicySetting.firstPosition);
      return false;
    },
  );
  return { diagnostics, files: scan.files };
};

export { enforceBaseline };
