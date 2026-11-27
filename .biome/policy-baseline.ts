import { readFileSync } from "node:fs";
import path from "node:path";
import { Schema } from "effect";
import type { PolicyScan } from "#policy/policy.runtime";
import type { PolicyDiagnostic } from "#policy/policy.types";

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
    readFileSync(path.join(import.meta.dir, "baseline.json"), "utf8"),
  );
  const remaining: Map<string, number> = new Map();
  for (const fingerprint of inherited) {
    remaining.set(fingerprint, (remaining.get(fingerprint) ?? 0) + 1);
  }
  const diagnostics: readonly PolicyDiagnostic[] = scan.diagnostics.filter(
    (diagnostic: PolicyDiagnostic): boolean => {
      const count: number = remaining.get(diagnostic.fingerprint) ?? 0;
      if (count === 0) return true;
      remaining.set(diagnostic.fingerprint, count - 1);
      return false;
    },
  );
  return { diagnostics, files: scan.files };
};

export { enforceBaseline };
