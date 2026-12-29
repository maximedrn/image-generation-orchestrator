import ts from "@typescript/typescript6";
import { PolicyRuleId } from "#policy/main/policy/policy.constants";

/** Primitive annotations add no contract when given a second type name. */
const directAliasKeywordKinds: ReadonlyArray<ts.SyntaxKind> = [
  ts.SyntaxKind.StringKeyword,
  ts.SyntaxKind.NumberKeyword,
  ts.SyntaxKind.BooleanKeyword,
  ts.SyntaxKind.BigIntKeyword,
  ts.SyntaxKind.SymbolKeyword,
  ts.SyntaxKind.UnknownKeyword,
  ts.SyntaxKind.AnyKeyword,
  ts.SyntaxKind.NeverKeyword,
  ts.SyntaxKind.VoidKeyword,
  ts.SyntaxKind.UndefinedKeyword,
];

const typePolicyNames = {
  returnType: "ReturnType",
  undefined: "undefined",
  nan: "NaN",
  const: "const",
  effect: "Effect",
  schemaBrand: "~effect/Schema/Schema",
  nodeModules: "/node_modules/",
  compilerLibrary: "/typescript/lib/lib.",
  compatibilityCompilerLibrary: "/@typescript/typescript6/lib/lib.",
  effectModule: "/effect/",
  zero: "0",
  target: "target",
  objectFlags: "objectFlags",
  annotation: "type",
} as const;

const typePolicyFirstIndex: number = 0;

const typePolicyIds = {
  returnType: PolicyRuleId.returnType,
  manualCheck: PolicyRuleId.manualCheck,
  runtimeTypeof: PolicyRuleId.runtimeTypeof,
  assertion: PolicyRuleId.assertion,
  nonNull: PolicyRuleId.nonNull,
  any: PolicyRuleId.any,
  explicit: PolicyRuleId.explicit,
  nullable: PolicyRuleId.nullable,
  literalUnion: PolicyRuleId.literalUnion,
  directAlias: PolicyRuleId.directAlias,
} as const;

const typePolicyMessages = {
  returnType: "Declare the result contract directly instead of ReturnType.",
  manualCheck: "Use Schema, Predicate, Option, ?. or ?? for absent values.",
  runtimeTypeof: "Use Schema or Predicate instead of runtime typeof.",
  assertion:
    "Use a validated or declared contract instead of a type assertion.",
  nonNull: "Handle absence explicitly instead of a non-null assertion.",
  any: "Use a precise contract or unknown instead of any.",
  implicitAny: "This binding or return contract resolves to implicit any.",
  explicitVariable: "Declare an explicit variable contract.",
  explicitParameter: "Declare an explicit parameter contract.",
  explicitReturn: "Declare an explicit return contract.",
  nullableReturn:
    "Represent normal absence with Option in the success contract.",
  literalUnion:
    "Derive literal unions from const objects or tuples instead of hardcoding members.",
  directAlias: "Use the original type directly instead of a redundant alias.",
} as const;

export {
  directAliasKeywordKinds,
  typePolicyFirstIndex,
  typePolicyIds,
  typePolicyMessages,
  typePolicyNames,
};
