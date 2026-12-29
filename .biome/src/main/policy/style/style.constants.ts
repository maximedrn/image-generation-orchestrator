import { PolicyRuleId } from "#policy/main/policy/policy.constants";

/** Shared class helper identities and source policy diagnostics. */
const StylePolicy = {
  rule: PolicyRuleId.tailwindClasses,
  helper: "cn",
  rawHelper: "cnNoMerge",
  publicModule: "@service/ui",
  attribute: /^(?:class|className|\w+ClassName)$/,
  module: /(?:^|\/)class-name\.utils$/,
  implementation: /(?:^|[\\/])css[\\/]class-name\.utils\.ts$/,
  dependencies: /(?:^|[\\/])node_modules[\\/]/,
  whitespace: /\s/,
  helperMessage:
    "Compose class values with cn(...), including forwarded styles.",
  tokenMessage: "Pass each Tailwind class as a separate cn argument.",
} as const;

export { StylePolicy };
