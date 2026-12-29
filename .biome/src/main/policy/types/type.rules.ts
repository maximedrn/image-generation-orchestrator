import ts from "@typescript/typescript6";
import { Option } from "effect";
import type { PolicyRule, RuleContext } from "#policy/main/policy/policy.types";
import { isSchemaExpression } from "#policy/main/policy/documentation/documentation.rules";
import {
  directAliasKeywordKinds,
  typePolicyFirstIndex,
  typePolicyIds,
  typePolicyMessages,
  typePolicyNames,
} from "#policy/main/policy/types/type.constants";

/**
 * Resolves imported aliases before inspecting the declaration's real origin.
 *
 * @param {ts.Symbol | undefined} symbol - A possibly imported source symbol.
 * @param {ts.TypeChecker} checker - The current compiler's semantic checker.
 * @return {Option.Option<ts.Symbol>} The optional declaration symbol.
 */
const resolveSymbol = (
  symbol: ts.Symbol | undefined,
  checker: ts.TypeChecker,
): Option.Option<ts.Symbol> => {
  if (!symbol) return Option.none();
  return Option.some(
    symbol.flags & ts.SymbolFlags.Alias
      ? checker.getAliasedSymbol(symbol)
      : symbol,
  );
};

/**
 * Identifies declarations belonging to TypeScript's standard libraries.
 *
 * @param {ts.Declaration} declaration - A resolved declaration to inspect.
 * @return {boolean} Whether the compiler supplies this declaration.
 */
const isCompilerDeclaration = (declaration: ts.Declaration): boolean => {
  const source: ts.SourceFile = declaration.getSourceFile();
  return (
    source.isDeclarationFile &&
    (source.fileName.includes(typePolicyNames.compilerLibrary) ||
      source.fileName.includes(typePolicyNames.compatibilityCompilerLibrary))
  );
};

/**
 * Follows type aliases while distinguishing the built-in utility from shadows.
 *
 * @param {ts.Node} node - A type node or alias body under consideration.
 * @param {RuleContext} context - The checker and source being inspected.
 * @param {Set<ts.Symbol>} seen - Aliases already visited to prevent cycles.
 * @param {boolean} inspectArguments - Whether nested type syntax is relevant.
 * @return {boolean} Whether the node depends on built-in ReturnType.
 */
const referencesReturnType = (
  node: ts.Node,
  context: RuleContext,
  seen: Set<ts.Symbol>,
  inspectArguments: boolean = true,
): boolean => {
  if (
    node.getSourceFile().fileName.includes(typePolicyNames.nodeModules) &&
    (ts.isTypeLiteralNode(node) ||
      ts.isFunctionTypeNode(node) ||
      ts.isConstructorTypeNode(node) ||
      ts.isMappedTypeNode(node))
  )
    return false;
  if (ts.isTypeReferenceNode(node) || ts.isImportTypeNode(node)) {
    const reference: ts.EntityName | undefined = ts.isTypeReferenceNode(node)
      ? node.typeName
      : node.qualifier;
    const symbol: Option.Option<ts.Symbol> = resolveSymbol(
      reference ? context.checker.getSymbolAtLocation(reference) : undefined,
      context.checker,
    );
    if (Option.isSome(symbol)) {
      const resolved: ts.Symbol = symbol.value;
      const declarations: ReadonlyArray<ts.Declaration> =
        resolved.declarations ?? [];
      if (
        resolved.name === typePolicyNames.returnType &&
        declarations.some(isCompilerDeclaration)
      ) {
        return true;
      }
      if (!seen.has(resolved)) {
        seen.add(resolved);
        for (const declaration of declarations) {
          if (
            ts.isTypeAliasDeclaration(declaration) &&
            referencesReturnType(declaration.type, context, seen)
          ) {
            return true;
          }
        }
      }
    }
  }
  if (
    (ts.isTypeReferenceNode(node) || ts.isImportTypeNode(node)) &&
    !inspectArguments
  )
    return false;
  return (
    ts.forEachChild(node, (child: ts.Node) =>
      referencesReturnType(child, context, seen) ? true : undefined,
    ) ?? false
  );
};

/**
 * Removes grouping parentheses without interpreting source text.
 *
 * @param {ts.Expression} expression - An expression containing optional groups.
 * @return {ts.Expression} The innermost grouped expression.
 */
const unwrapExpression = (expression: ts.Expression): ts.Expression =>
  ts.isParenthesizedExpression(expression)
    ? unwrapExpression(expression.expression)
    : expression;

/**
 * Recognizes actual nullish and NaN sentinels, respecting local shadows.
 *
 * @param {ts.Expression} expression - One side of an equality expression.
 * @param {RuleContext} context - Compiler state for resolving global names.
 * @return {boolean} Whether the operand is an absent-value sentinel.
 */
const isAbsentOperand = (
  expression: ts.Expression,
  context: RuleContext,
): boolean => {
  const operand: ts.Expression = unwrapExpression(expression);
  if (operand.kind === ts.SyntaxKind.NullKeyword) return true;
  if (ts.isVoidExpression(operand)) {
    const argument: ts.Expression = unwrapExpression(operand.expression);
    return (
      ts.isNumericLiteral(argument) && argument.text === typePolicyNames.zero
    );
  }
  const name: ts.Node = ts.isPropertyAccessExpression(operand)
    ? operand.name
    : ts.isElementAccessExpression(operand)
      ? operand.argumentExpression
      : operand;
  if (!ts.isIdentifier(name) && !ts.isStringLiteral(name)) return false;
  if (
    name.text !== typePolicyNames.undefined &&
    name.text !== typePolicyNames.nan
  ) {
    return false;
  }
  const symbol: ts.Symbol | undefined = ts.isElementAccessExpression(operand)
    ? context.checker.getPropertyOfType(
        context.checker.getTypeAtLocation(operand.expression),
        name.text,
      )
    : context.checker.getSymbolAtLocation(name);
  return Boolean(
    symbol?.declarations?.some(isCompilerDeclaration) ||
      (name.text === typePolicyNames.undefined &&
        !symbol?.declarations?.length &&
        context.checker.getTypeAtLocation(operand).flags &
          ts.TypeFlags.Undefined),
  );
};

/**
 * Recognizes the four equality operators subject to absent-value policy.
 *
 * @param {ts.SyntaxKind} kind - A compiler token kind.
 * @return {boolean} Whether the token compares equality or inequality.
 */
const isEquality = (kind: ts.SyntaxKind): boolean =>
  kind === ts.SyntaxKind.EqualsEqualsToken ||
  kind === ts.SyntaxKind.EqualsEqualsEqualsToken ||
  kind === ts.SyntaxKind.ExclamationEqualsToken ||
  kind === ts.SyntaxKind.ExclamationEqualsEqualsToken;

/**
 * Distinguishes literal const derivation from a coercive type assertion.
 *
 * @param {ts.TypeNode} type - The assertion's compiler type syntax.
 * @return {boolean} Whether the assertion requests const inference.
 */
const isConstType = (type: ts.TypeNode): boolean =>
  ts.isTypeReferenceNode(type) &&
  ts.isIdentifier(type.typeName) &&
  type.typeName.text === typePolicyNames.const;

/**
 * Recognizes declarations supplied by installed libraries or frameworks.
 *
 * @param {ts.Declaration | undefined} declaration - A callable declaration.
 * @return {boolean} Whether the declaration belongs to a dependency.
 */
const isExternalDeclaration = (
  declaration: ts.Declaration | undefined,
): boolean =>
  declaration?.getSourceFile().fileName.includes(typePolicyNames.nodeModules) ??
  false;

/**
 * Reads contextual contracts only for executable function expressions.
 *
 * @param {ts.Node} node - A possible arrow or function expression.
 * @param {RuleContext} context - The compiler-backed policy input.
 * @return {Option.Option<ts.Type>} The optional surrounding callable contract.
 */
const contextualCallable = (
  node: ts.Node,
  context: RuleContext,
): Option.Option<ts.Type> =>
  ts.isArrowFunction(node) || ts.isFunctionExpression(node)
    ? Option.fromNullable(context.checker.getContextualType(node))
    : Option.none();

/**
 * Reads signatures from an optional compiler-supplied contextual contract.
 *
 * @param {ts.Node} node - The expression receiving the contextual contract.
 * @param {RuleContext} context - The checker resolving contextual signatures.
 * @return {ReadonlyArray<ts.Signature>} The available callable signatures.
 */
const contextualSignatures = (
  node: ts.Node,
  context: RuleContext,
): ReadonlyArray<ts.Signature> => {
  const contextual: Option.Option<ts.Type> = contextualCallable(node, context);
  if (Option.isNone(contextual)) return [];
  const callable: ts.Type = context.checker.getNonNullableType(
    contextual.value,
  );
  const members: ReadonlyArray<ts.Type> = callable.isUnion()
    ? callable.types
    : [callable];
  return members.flatMap(
    (member: ts.Type): ReadonlyArray<ts.Signature> =>
      member.getCallSignatures(),
  );
};

/**
 * Finds explicit outer contracts inherited by callbacks and curried functions.
 *
 * @param {ts.Node} node - The function or expression receiving a contract.
 * @param {RuleContext} context - Compiler state for contextual callable types.
 * @return {boolean} Whether a written callable contract supplies this type.
 */
const hasDeclaredContext = (node: ts.Node, context: RuleContext): boolean => {
  if (
    (ts.isArrowFunction(node) || ts.isFunctionExpression(node)) &&
    !contextualSignatures(node, context).length
  ) {
    return false;
  }
  const parent: ts.Node = node.parent;
  if (ts.isVariableDeclaration(parent) && parent.type) return true;
  if (ts.isPropertyDeclaration(parent) && parent.type) return true;
  if (ts.isSatisfiesExpression(parent)) return true;
  if (ts.isParenthesizedExpression(parent)) {
    return hasDeclaredContext(parent, context);
  }
  if (ts.isArrowFunction(parent) && parent.body === node) {
    return Boolean(parent.type) || hasDeclaredContext(parent, context);
  }
  if (ts.isReturnStatement(parent)) {
    let enclosing: ts.Node | undefined = parent.parent;
    while (enclosing && !ts.isFunctionLike(enclosing))
      enclosing = enclosing.parent;
    return Boolean(
      enclosing &&
        ts.isFunctionLike(enclosing) &&
        (enclosing.type || hasDeclaredContext(enclosing, context)),
    );
  }
  if (ts.isPropertyAssignment(parent)) {
    return Boolean(contextualSignatures(node, context).length);
  }
  return false;
};

/**
 * Checks whether an installed dependency imposes a callable contract.
 *
 * @param {ts.Node} node - The expression receiving the callable contract.
 * @param {RuleContext} context - The compiler-backed source context.
 * @return {boolean} Whether a dependency declares the contextual signature.
 */
const hasExternalCallableContext = (
  node: ts.Node,
  context: RuleContext,
): boolean =>
  contextualSignatures(node, context).some(
    (signature: ts.Signature): boolean =>
      isExternalDeclaration(signature.getDeclaration()) &&
      !isCompilerDeclaration(signature.getDeclaration()),
  );

/**
 * Recognizes genuine Schema values and approved const object derivation.
 *
 * @param {ts.Expression | undefined} initializer - A variable initializer.
 * @param {RuleContext} context - The checker resolving Schema's brand.
 * @return {boolean} Whether inference preserves an approved source contract.
 */
const isApprovedDerivation = (
  initializer: ts.Expression | undefined,
  context: RuleContext,
): boolean => {
  if (!initializer) return false;
  const expression: ts.Expression = unwrapExpression(initializer);
  if (ts.isSatisfiesExpression(expression)) {
    return isApprovedDerivation(expression.expression, context);
  }
  if (
    ts.isCallExpression(expression) &&
    isSchemaExpression(expression, context)
  ) {
    return true;
  }
  if (ts.isAsExpression(expression) && isConstType(expression.type)) {
    const value: ts.Expression = unwrapExpression(expression.expression);
    return (
      ts.isObjectLiteralExpression(value) || ts.isArrayLiteralExpression(value)
    );
  }
  if (
    (ts.isArrowFunction(expression) || ts.isFunctionExpression(expression)) &&
    expression.type &&
    expression.parameters.every((parameter: ts.ParameterDeclaration): boolean =>
      Boolean(parameter.type),
    )
  ) {
    return true;
  }
  const schemaBrand: ts.Symbol | undefined = context.checker
    .getTypeAtLocation(expression)
    .getProperty(typePolicyNames.schemaBrand);
  return (
    schemaBrand?.declarations?.some((declaration: ts.Declaration): boolean =>
      declaration
        .getSourceFile()
        .fileName.includes(typePolicyNames.effectModule),
    ) ?? false
  );
};

/**
 * Narrows compiler reference objects without coercing their runtime type.
 *
 * @param {ts.Type} type - A semantic compiler type.
 * @return {boolean} Whether type arguments are available on the type.
 */
const isTypeReference = (type: ts.Type): type is ts.TypeReference =>
  Boolean(type.flags & ts.TypeFlags.Object) &&
  typePolicyNames.target in type &&
  typePolicyNames.objectFlags in type;

/**
 * Detects inferred any in wrapper arguments and source-owned object fields.
 *
 * @param {ts.Type} type - A source binding or signature's inferred type.
 * @param {RuleContext} context - The checker resolving source-owned contracts.
 * @param {Set<ts.Type>} seen - The types inspected in recursive aliases.
 * @return {boolean} Whether the inferred source contract contains any.
 */
const containsInferredAny = (
  type: ts.Type,
  context: RuleContext,
  seen: Set<ts.Type>,
): boolean => {
  if (type.flags & ts.TypeFlags.Any) return true;
  if (seen.has(type)) return false;
  seen.add(type);
  if (type.isUnionOrIntersection()) {
    return type.types.some((member: ts.Type): boolean =>
      containsInferredAny(member, context, seen),
    );
  }
  if (
    isTypeReference(type) &&
    context.checker
      .getTypeArguments(type)
      .some((argument: ts.Type): boolean =>
        containsInferredAny(argument, context, seen),
      )
  ) {
    return true;
  }
  const ownsAnyField: boolean = type
    .getProperties()
    .some((property: ts.Symbol): boolean => {
      const sourceOwned: boolean =
        property.declarations?.some(
          (declaration: ts.Declaration): boolean =>
            declaration.getSourceFile() === context.sourceFile,
        ) ?? false;
      return (
        sourceOwned &&
        containsInferredAny(
          context.checker.getTypeOfSymbolAtLocation(
            property,
            context.sourceFile,
          ),
          context,
          seen,
        )
      );
    });
  if (ownsAnyField) return true;
  const sourceOwned: boolean =
    type
      .getSymbol()
      ?.declarations?.some(
        (declaration: ts.Declaration): boolean =>
          declaration.getSourceFile() === context.sourceFile,
      ) ?? false;
  return (
    sourceOwned &&
    context.checker
      .getIndexInfosOfType(type)
      .some((index: ts.IndexInfo): boolean =>
        containsInferredAny(index.type, context, seen),
      )
  );
};

/**
 * Identifies the real Effect model rather than an unrelated local namesake.
 *
 * @param {ts.Type} type - A semantic source type to inspect.
 * @return {boolean} Whether the type refers to Effect's generic interface.
 */
const isEffectType = (type: ts.Type): type is ts.TypeReference => {
  const symbol: ts.Symbol | undefined = type.getSymbol();
  return Boolean(
    symbol?.name === typePolicyNames.effect &&
      symbol.declarations?.some((declaration: ts.Declaration): boolean =>
        declaration
          .getSourceFile()
          .fileName.includes(typePolicyNames.effectModule),
      ) &&
      isTypeReference(type),
  );
};

/**
 * Recognizes Effect contracts combined with additional union or brand types.
 *
 * @param {ts.Type} type - The source binding's resolved success contract.
 * @return {boolean} Whether a union or intersection includes an Effect model.
 */
const containsEffectContract = (type: ts.Type): boolean =>
  isEffectType(type) ||
  (type.isUnionOrIntersection() && type.types.some(containsEffectContract));

/**
 * Detects absent success values through aliases, promises and Effect wrappers.
 *
 * @param {ts.Type} type - The resolved success or return type.
 * @param {RuleContext} context - The checker resolving wrappers and aliases.
 * @param {Set<ts.Type>} seen - Types visited while unwrapping recursive models.
 * @return {boolean} Whether null or undefined belongs to the success contract.
 */
const containsNullableSuccess = (
  type: ts.Type,
  context: RuleContext,
  seen: Set<ts.Type>,
): boolean => {
  if (type.flags & (ts.TypeFlags.Null | ts.TypeFlags.Undefined)) return true;
  if (seen.has(type)) return false;
  seen.add(type);
  if (type.isUnionOrIntersection()) {
    return type.types.some((member: ts.Type): boolean =>
      containsNullableSuccess(member, context, seen),
    );
  }
  const awaited: ts.Type | undefined = context.checker.getAwaitedType(type);
  if (awaited && awaited !== type) {
    return containsNullableSuccess(awaited, context, seen);
  }
  if (isEffectType(type)) {
    const success: ts.Type | undefined = context.checker
      .getTypeArguments(type)
      .at(typePolicyFirstIndex);
    return Boolean(success && containsNullableSuccess(success, context, seen));
  }
  return false;
};

/**
 * Limits nullable callback exceptions to the dependency's original contract.
 *
 * @param {ts.Node} node - A callback or component with contextual typing.
 * @param {RuleContext} context - The checker resolving the original signature.
 * @param {ts.Type} result - The callback's inferred or written return type.
 * @return {boolean} Whether the dependency itself declares nullable success.
 */
const hasImposedNullableContext = (
  node: ts.Node,
  context: RuleContext,
  result: ts.Type,
): boolean =>
  contextualSignatures(node, context).some(
    (signature: ts.Signature): boolean => {
      const declaration: ts.SignatureDeclaration = signature.getDeclaration();
      if (
        !isExternalDeclaration(declaration) ||
        isCompilerDeclaration(declaration) ||
        !declaration.type
      )
        return false;
      const imposed: ts.Type = context.checker.getTypeFromTypeNode(
        declaration.type,
      );
      if (containsNullableSuccess(imposed, context, new Set())) return true;
      const awaited: ts.Type =
        context.checker.getAwaitedType(imposed) ?? imposed;
      const imposedMembers: ReadonlyArray<ts.Type> = awaited.isUnion()
        ? awaited.types
        : [awaited];
      if (
        !imposedMembers.some((member: ts.Type): boolean =>
          Boolean(member.flags & ts.TypeFlags.Void),
        )
      )
        return false;
      const actual: ts.Type = context.checker.getAwaitedType(result) ?? result;
      const actualMembers: ReadonlyArray<ts.Type> = actual.isUnion()
        ? actual.types
        : [actual];
      return (
        actualMembers.some((member: ts.Type): boolean =>
          Boolean(member.flags & ts.TypeFlags.Undefined),
        ) &&
        actualMembers.every(
          (member: ts.Type): boolean =>
            Boolean(member.flags & ts.TypeFlags.Undefined) ||
            !containsNullableSuccess(member, context, new Set()),
        )
      );
    },
  );

/**
 * Recognizes signatures that have a return value rather than constructor state.
 *
 * @param {ts.Node} node - A compiler node under inspection.
 * @return {boolean} Whether the node has a callable return contract.
 */
const isReturningCallable = (node: ts.Node): node is ts.SignatureDeclaration =>
  ts.isFunctionLike(node) &&
  !ts.isConstructorDeclaration(node) &&
  !ts.isConstructSignatureDeclaration(node) &&
  !ts.isConstructorTypeNode(node) &&
  !ts.isIndexSignatureDeclaration(node) &&
  !ts.isSetAccessorDeclaration(node);

/**
 * Inspects written and inferred contracts belonging to a source signature.
 *
 * @param {ts.SignatureDeclaration} node - The local callable declaration.
 * @param {RuleContext} context - Compiler state and diagnostic collection.
 * @return {void} No value; diagnostics are reported through the context.
 */
const inspectCallable = (
  node: ts.SignatureDeclaration,
  context: RuleContext,
): void => {
  const signature: ts.Signature | undefined =
    context.checker.getSignatureFromDeclaration(node);
  if (!signature) return;
  const result: ts.Type = context.checker.getReturnTypeOfSignature(signature);
  const declaredContext: boolean = hasDeclaredContext(node, context);
  const externalContext: boolean = hasExternalCallableContext(node, context);
  if (!node.type && containsInferredAny(result, context, new Set())) {
    context.report(typePolicyIds.any, node, typePolicyMessages.implicitAny);
  }
  if (!node.type && !declaredContext && !externalContext) {
    context.report(
      typePolicyIds.explicit,
      node,
      typePolicyMessages.explicitReturn,
    );
  }
  if (
    !hasImposedNullableContext(node, context, result) &&
    !(
      declaredContext &&
      contextualSignatures(node, context).some(
        (contextual: ts.Signature): boolean =>
          contextual.getDeclaration().getSourceFile() === context.sourceFile,
      ) &&
      (ts.isArrowFunction(node) || ts.isFunctionExpression(node))
    ) &&
    containsNullableSuccess(result, context, new Set())
  ) {
    context.report(
      typePolicyIds.nullable,
      node,
      typePolicyMessages.nullableReturn,
    );
  }
};

/**
 * Accepts iteration bindings whose iterable already declares its contract.
 *
 * @param {ts.VariableDeclaration} node - The iteration's variable declaration.
 * @param {RuleContext} context - The checker resolving the iterable contract.
 * @return {boolean} Whether the iterable supplies an explicit binding type.
 */
const isTypedIterationBinding = (
  node: ts.VariableDeclaration,
  context: RuleContext,
): boolean => {
  if (
    !ts.isVariableDeclarationList(node.parent) ||
    !ts.isForOfStatement(node.parent.parent)
  )
    return false;
  const expression: ts.Expression = unwrapExpression(
    node.parent.parent.expression,
  );
  const contract: ts.Type = context.checker.getTypeAtLocation(expression);
  if (containsInferredAny(contract, context, new Set())) return false;
  if (isApprovedDerivation(expression, context)) return true;
  if (ts.isCallExpression(expression)) {
    const signature: ts.Signature | undefined =
      context.checker.getResolvedSignature(expression);
    return Boolean(signature?.getDeclaration().type);
  }
  const symbol: Option.Option<ts.Symbol> = resolveSymbol(
    context.checker.getSymbolAtLocation(expression),
    context.checker,
  );
  return (
    Option.isSome(symbol) &&
    (symbol.value.declarations?.some(
      (declaration: ts.Declaration): boolean =>
        typePolicyNames.annotation in declaration && Boolean(declaration.type),
    ) ??
      false)
  );
};

/**
 * Checks local binding contracts while leaving external declarations untouched.
 *
 * @param {ts.Node} node - A source variable, parameter, or binding element.
 * @param {RuleContext} context - Compiler state and diagnostic collection.
 * @return {void} No value; diagnostics are emitted for missing contracts.
 */
const inspectBinding = (node: ts.Node, context: RuleContext): void => {
  if (ts.isVariableDeclaration(node) || ts.isPropertyDeclaration(node)) {
    if (
      !node.type &&
      !isApprovedDerivation(node.initializer, context) &&
      !(
        ts.isVariableDeclaration(node) && isTypedIterationBinding(node, context)
      )
    ) {
      context.report(
        typePolicyIds.explicit,
        node,
        typePolicyMessages.explicitVariable,
      );
    }
    const contract: ts.Type = context.checker.getTypeAtLocation(node);
    if (
      containsEffectContract(contract) &&
      containsNullableSuccess(contract, context, new Set())
    ) {
      context.report(
        typePolicyIds.nullable,
        node,
        typePolicyMessages.nullableReturn,
      );
    }
  }
  if (ts.isParameter(node) && !node.type) {
    if (
      !hasDeclaredContext(node.parent, context) &&
      !hasExternalCallableContext(node.parent, context)
    ) {
      context.report(
        typePolicyIds.explicit,
        node,
        typePolicyMessages.explicitParameter,
      );
    }
  }
  if (
    (ts.isVariableDeclaration(node) ||
      ts.isParameter(node) ||
      ts.isBindingElement(node) ||
      ts.isPropertyDeclaration(node)) &&
    ts.isIdentifier(node.name) &&
    !hasBindingAnnotation(node) &&
    containsInferredAny(
      context.checker.getTypeAtLocation(node.name),
      context,
      new Set(),
    )
  ) {
    context.report(typePolicyIds.any, node, typePolicyMessages.implicitAny);
  }
};

/**
 * Finds written binding types, including an enclosing destructuring contract.
 *
 * @param {ts.Node} node - A source binding or nested binding element.
 * @return {boolean} Whether the binding receives an explicit type annotation.
 */
const hasBindingAnnotation = (node: ts.Node): boolean => {
  if (typePolicyNames.annotation in node && node.type) return true;
  if (ts.isBindingElement(node)) {
    return hasBindingAnnotation(node.parent.parent);
  }
  return false;
};

/**
 * Removes grouping parentheses from an annotation without resolving aliases.
 *
 * @param {ts.TypeNode} node - The grouped or ungrouped type annotation.
 * @return {ts.TypeNode} The innermost written type expression.
 */
const ungroupedType = (node: ts.TypeNode): ts.TypeNode =>
  ts.isParenthesizedTypeNode(node) ? ungroupedType(node.type) : node;

/**
 * Compares parameter contract types while matching generic parameters by slot.
 *
 * Distinct structural contracts are preserved conservatively. Shared types,
 * corresponding parameters and matching generic arguments establish the
 * equivalence needed to report an alias as redundant.
 *
 * @param {ts.Type} left - The alias parameter's constraint or default type.
 * @param {ts.Type} right - The target parameter's corresponding contract.
 * @param {ReadonlyArray<ts.TypeParameterDeclaration>} parameters - Alias slots.
 * @param {ReadonlyArray<ts.TypeParameterDeclaration>} originals - Target slots.
 * @param {RuleContext} context - The checker resolving parameter identities.
 * @return {boolean} Whether both contracts describe the same parameter types.
 */
const sameParameterType = (
  left: ts.Type,
  right: ts.Type,
  parameters: ReadonlyArray<ts.TypeParameterDeclaration>,
  originals: ReadonlyArray<ts.TypeParameterDeclaration>,
  context: RuleContext,
): boolean => {
  if (left === right) return true;
  if (left.isTypeParameter() && right.isTypeParameter()) {
    const index: number = parameters.findIndex(
      (parameter: ts.TypeParameterDeclaration): boolean =>
        context.checker.getTypeAtLocation(parameter.name) === left,
    );
    const original: ts.TypeParameterDeclaration | undefined = originals[index];
    return Boolean(
      original && context.checker.getTypeAtLocation(original.name) === right,
    );
  }
  if (
    isTypeReference(left) &&
    isTypeReference(right) &&
    left.target === right.target
  ) {
    const leftArguments: ReadonlyArray<ts.Type> =
      context.checker.getTypeArguments(left);
    const rightArguments: ReadonlyArray<ts.Type> =
      context.checker.getTypeArguments(right);
    return (
      leftArguments.length === rightArguments.length &&
      leftArguments.every((argument: ts.Type, index: number): boolean => {
        const corresponding: ts.Type | undefined = rightArguments[index];
        return Boolean(
          corresponding &&
            sameParameterType(
              argument,
              corresponding,
              parameters,
              originals,
              context,
            ),
        );
      })
    );
  }
  return false;
};

/**
 * Compares optional constraints or defaults without discarding specialization.
 *
 * @param {ts.TypeNode | undefined} left - The alias's written contract.
 * @param {ts.TypeNode | undefined} right - The target's written contract.
 * @param {ReadonlyArray<ts.TypeParameterDeclaration>} parameters - Alias slots.
 * @param {ReadonlyArray<ts.TypeParameterDeclaration>} originals - Target slots.
 * @param {RuleContext} context - The checker resolving the written types.
 * @return {boolean} Whether both slots retain the same constraint or default.
 */
const sameParameterContract = (
  left: ts.TypeNode | undefined,
  right: ts.TypeNode | undefined,
  parameters: ReadonlyArray<ts.TypeParameterDeclaration>,
  originals: ReadonlyArray<ts.TypeParameterDeclaration>,
  context: RuleContext,
): boolean => {
  if (!left || !right) return !left && !right;
  return sameParameterType(
    context.checker.getTypeFromTypeNode(left),
    context.checker.getTypeFromTypeNode(right),
    parameters,
    originals,
    context,
  );
};

/**
 * Detects declarations that only rename a primitive or named type constructor.
 *
 * Generic forwarding is redundant only with unchanged constraints/defaults.
 * Specialized arguments, mapped contracts and const-derived types remain
 * independent type constructions.
 *
 * @param {ts.TypeAliasDeclaration} node - The source alias under inspection.
 * @param {RuleContext} context - The checker resolving the target contract.
 * @return {boolean} Whether consumers can use the original type directly.
 */
const isDirectTypeAlias = (
  node: ts.TypeAliasDeclaration,
  context: RuleContext,
): boolean => {
  const parameters: ReadonlyArray<ts.TypeParameterDeclaration> =
    node.typeParameters ?? [];
  const hasNoParameterContract: boolean = parameters.every(
    (parameter: ts.TypeParameterDeclaration): boolean =>
      !parameter.constraint && !parameter.default,
  );
  const target: ts.TypeNode = ungroupedType(node.type);
  if (directAliasKeywordKinds.includes(target.kind)) {
    return hasNoParameterContract;
  }
  if (
    !ts.isTypeReferenceNode(target) &&
    !(ts.isImportTypeNode(target) && target.qualifier && !target.isTypeOf)
  ) {
    return false;
  }
  const typeArguments: ReadonlyArray<ts.TypeNode> = target.typeArguments ?? [];
  if (!typeArguments.length) return hasNoParameterContract;
  const reference: ts.EntityName | undefined = ts.isTypeReferenceNode(target)
    ? target.typeName
    : target.qualifier;
  const symbol: Option.Option<ts.Symbol> = resolveSymbol(
    reference ? context.checker.getSymbolAtLocation(reference) : undefined,
    context.checker,
  );
  if (Option.isNone(symbol)) return false;
  const declaration:
    | ts.ClassDeclaration
    | ts.InterfaceDeclaration
    | ts.TypeAliasDeclaration
    | undefined = symbol.value.declarations?.find(
    (
      item: ts.Declaration,
    ): item is
      | ts.ClassDeclaration
      | ts.InterfaceDeclaration
      | ts.TypeAliasDeclaration =>
      ts.isClassDeclaration(item) ||
      ts.isInterfaceDeclaration(item) ||
      ts.isTypeAliasDeclaration(item),
  );
  const originals: ReadonlyArray<ts.TypeParameterDeclaration> =
    declaration?.typeParameters ?? [];
  return (
    typeArguments.length === parameters.length &&
    originals.length === parameters.length &&
    typeArguments.every((argument: ts.TypeNode, index: number): boolean => {
      const forwarded: ts.TypeNode = ungroupedType(argument);
      const parameter: ts.TypeParameterDeclaration | undefined =
        parameters[index];
      const original: ts.TypeParameterDeclaration | undefined =
        originals[index];
      if (!parameter || !original) return false;
      // The checker also reads defaults from merged declarations.
      const originalDefault: ts.Type | undefined =
        context.checker.getDefaultFromTypeParameter(
          context.checker.getTypeAtLocation(original.name),
        );
      const sameDefault: boolean = parameter.default
        ? Boolean(
            originalDefault &&
              sameParameterType(
                context.checker.getTypeFromTypeNode(parameter.default),
                originalDefault,
                parameters,
                originals,
                context,
              ),
          )
        : !originalDefault;
      return (
        ts.isTypeReferenceNode(forwarded) &&
        !forwarded.typeArguments?.length &&
        ts.isIdentifier(forwarded.typeName) &&
        forwarded.typeName.text === parameter.name.text &&
        sameParameterContract(
          parameter.constraint,
          original.constraint,
          parameters,
          originals,
          context,
        ) &&
        sameDefault
      );
    })
  );
};

/**
 * Finds string or numeric literals written directly inside a union member.
 *
 * Parentheses do not change the policy. Const-derived indexed types and
 * references to dependency contracts contain no written literal members.
 *
 * @param {ts.TypeNode} node - A direct member of the union being inspected.
 * @return {boolean} Whether the member hardcodes a string or numeric value.
 */
const isHardcodedUnionMember = (node: ts.TypeNode): boolean => {
  const member: ts.TypeNode = ungroupedType(node);
  if (!ts.isLiteralTypeNode(member)) return false;
  const literal: ts.LiteralTypeNode["literal"] = member.literal;
  return (
    ts.isStringLiteralLike(literal) ||
    ts.isNumericLiteral(literal) ||
    ts.isBigIntLiteral(literal) ||
    (ts.isPrefixUnaryExpression(literal) &&
      (ts.isNumericLiteral(literal.operand) ||
        ts.isBigIntLiteral(literal.operand)))
  );
};

/**
 * Enforces type and syntax policy using the current TypeScript compiler model.
 *
 * @param {RuleContext} context - Source, checker and diagnostic collection.
 * @return {void} No value; violations are collected by the policy runner.
 */
const inspectTypes: PolicyRule = (context: RuleContext): void => {
  /**
   * Visits only the requested source file, preserving dependency declarations.
   *
   * @param {ts.Node} node - The current compiler AST node.
   * @return {void} No value; diagnostics are reported in source order.
   */
  const visit = (node: ts.Node): void => {
    if (ts.isTypeAliasDeclaration(node) && isDirectTypeAlias(node, context)) {
      context.report(
        typePolicyIds.directAlias,
        node.name,
        typePolicyMessages.directAlias,
      );
    }
    if (ts.isUnionTypeNode(node) && node.types.some(isHardcodedUnionMember)) {
      context.report(
        typePolicyIds.literalUnion,
        node,
        typePolicyMessages.literalUnion,
      );
    }
    if (
      (ts.isTypeReferenceNode(node) || ts.isImportTypeNode(node)) &&
      referencesReturnType(node, context, new Set(), false)
    ) {
      context.report(
        typePolicyIds.returnType,
        node,
        typePolicyMessages.returnType,
      );
    }
    if (
      ts.isBinaryExpression(node) &&
      isEquality(node.operatorToken.kind) &&
      (isAbsentOperand(node.left, context) ||
        isAbsentOperand(node.right, context))
    ) {
      context.report(
        typePolicyIds.manualCheck,
        node,
        typePolicyMessages.manualCheck,
      );
    }
    if (ts.isTypeOfExpression(node)) {
      context.report(
        typePolicyIds.runtimeTypeof,
        node,
        typePolicyMessages.runtimeTypeof,
      );
    }
    if (
      (ts.isAsExpression(node) || ts.isTypeAssertionExpression(node)) &&
      !isConstType(node.type)
    ) {
      context.report(
        typePolicyIds.assertion,
        node,
        typePolicyMessages.assertion,
      );
    }
    if (ts.isNonNullExpression(node)) {
      context.report(typePolicyIds.nonNull, node, typePolicyMessages.nonNull);
    }
    if (node.kind === ts.SyntaxKind.AnyKeyword) {
      context.report(typePolicyIds.any, node, typePolicyMessages.any);
    }
    if (isReturningCallable(node)) inspectCallable(node, context);
    inspectBinding(node, context);
    ts.forEachChild(node, visit);
  };
  visit(context.sourceFile);
};

export const typeRules: ReadonlyArray<PolicyRule> = [inspectTypes];
