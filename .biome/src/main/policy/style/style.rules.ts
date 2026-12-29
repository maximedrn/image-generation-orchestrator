import ts from "@typescript/typescript6";
import { Option } from "effect";
import type { PolicyRule, RuleContext } from "#policy/main/policy/policy.types";
import { StylePolicy } from "#policy/main/policy/style/style.constants";

/**
 * Removes source wrappers without changing the underlying class expression.
 * @param {ts.Expression} node - The source expression being inspected.
 * @return {ts.Expression} The expression beneath type and grouping wrappers.
 */
const unwrap = (node: ts.Expression): ts.Expression => {
  if (
    ts.isParenthesizedExpression(node) ||
    ts.isAsExpression(node) ||
    ts.isSatisfiesExpression(node) ||
    ts.isNonNullExpression(node)
  )
    return unwrap(node.expression);
  return node;
};

/**
 * Finds the static import owning a local named or namespace binding.
 * @param {ts.Node} node - The imported binding or its enclosing syntax.
 * @return {Option.Option<ts.ImportDeclaration>} The actual owning import.
 */
const importOwner = (node: ts.Node): Option.Option<ts.ImportDeclaration> => {
  if (ts.isImportDeclaration(node)) return Option.some(node);
  return node.parent ? importOwner(node.parent) : Option.none();
};

/**
 * Identifies the shared class utility without trusting a function's spelling.
 * @param {ts.Node} declaration - The imported binding's declaration.
 * @return {boolean} Whether it imports the shared UI class utilities.
 */
const importsClassHelpers = (declaration: ts.Node): boolean => {
  const owner: Option.Option<ts.ImportDeclaration> = importOwner(declaration);
  if (Option.isNone(owner) || !ts.isStringLiteral(owner.value.moduleSpecifier))
    return false;
  const moduleName: string = owner.value.moduleSpecifier.text;
  return (
    moduleName === StylePolicy.publicModule ||
    StylePolicy.module.test(moduleName)
  );
};

/**
 * Follows compiler-resolved imports and aliases to a shared class helper.
 * @param {ts.Expression} expression - The called or aliased helper expression.
 * @param {RuleContext} context - The source's own TypeScript checker.
 * @param {ReadonlySet<ts.Node>} visited - Aliases already followed.
 * @return {Option.Option<string>} The proven helper's exported name.
 */
const helperName = (
  expression: ts.Expression,
  context: RuleContext,
  visited: ReadonlySet<ts.Node> = new Set(),
): Option.Option<string> => {
  const node: ts.Expression = unwrap(expression);
  if (visited.has(node)) return Option.none();
  const next: Set<ts.Node> = new Set([...visited, node]);
  if (ts.isPropertyAccessExpression(node)) {
    const namespace: ts.Symbol | undefined =
      context.checker.getSymbolAtLocation(node.expression);
    if (
      namespace?.declarations?.some(
        (declaration: ts.Declaration): boolean =>
          ts.isNamespaceImport(declaration) && importsClassHelpers(declaration),
      ) &&
      (node.name.text === StylePolicy.helper ||
        node.name.text === StylePolicy.rawHelper)
    )
      return Option.some(node.name.text);
  }
  const symbol: ts.Symbol | undefined =
    context.checker.getSymbolAtLocation(node);
  const declarations: ReadonlyArray<ts.Declaration> =
    symbol?.declarations ?? [];
  for (const declaration of declarations) {
    if (ts.isImportSpecifier(declaration) && importsClassHelpers(declaration)) {
      const name: string = (declaration.propertyName ?? declaration.name).text;
      if (name === StylePolicy.helper || name === StylePolicy.rawHelper)
        return Option.some(name);
    }
    if (ts.isVariableDeclaration(declaration) && declaration.initializer) {
      if (
        ts.isIdentifier(declaration.name) &&
        (declaration.name.text === StylePolicy.helper ||
          declaration.name.text === StylePolicy.rawHelper) &&
        StylePolicy.implementation.test(declaration.getSourceFile().fileName)
      )
        return Option.some(declaration.name.text);
      const resolved: Option.Option<string> = helperName(
        declaration.initializer,
        context,
        next,
      );
      if (Option.isSome(resolved)) return resolved;
    }
  }
  return Option.none();
};

/**
 * Finds a locally declared initializer without inspecting dependency internals.
 * @param {ts.Expression} expression - A class value or style-object reference.
 * @param {RuleContext} context - The owning source's compiler checker.
 * @param {ReadonlySet<ts.Node>} visited - References already followed.
 * @return {Option.Option<ts.Expression>} The owned source initializer.
 */
const initializer = (
  expression: ts.Expression,
  context: RuleContext,
  visited: ReadonlySet<ts.Node> = new Set(),
): Option.Option<ts.Expression> => {
  const node: ts.Expression = unwrap(expression);
  if (visited.has(node)) return Option.none();
  const next: Set<ts.Node> = new Set([...visited, node]);
  if (ts.isObjectLiteralExpression(node) || ts.isArrayLiteralExpression(node))
    return Option.some(node);
  const symbol: ts.Symbol | undefined =
    context.checker.getSymbolAtLocation(node);
  const resolved: ts.Symbol | undefined =
    symbol && symbol.flags & ts.SymbolFlags.Alias
      ? context.checker.getAliasedSymbol(symbol)
      : symbol;
  const declarations: ReadonlyArray<ts.Declaration> =
    resolved?.declarations ?? [];
  for (const declaration of declarations) {
    if (StylePolicy.dependencies.test(declaration.getSourceFile().fileName))
      continue;
    if (ts.isShorthandPropertyAssignment(declaration)) {
      const value: ts.Symbol | undefined =
        context.checker.getShorthandAssignmentValueSymbol(declaration);
      const bindings: ReadonlyArray<ts.Declaration> = value?.declarations ?? [];
      for (const binding of bindings) {
        if (ts.isVariableDeclaration(binding) && binding.initializer)
          return Option.some(unwrap(binding.initializer));
      }
    }
    if (
      (ts.isVariableDeclaration(declaration) ||
        ts.isPropertyAssignment(declaration) ||
        ts.isPropertyDeclaration(declaration)) &&
      declaration.initializer
    )
      return Option.some(unwrap(declaration.initializer));
  }
  if (
    ts.isPropertyAccessExpression(node) ||
    ts.isElementAccessExpression(node)
  ) {
    const base: Option.Option<ts.Expression> = initializer(
      node.expression,
      context,
      next,
    );
    if (Option.isSome(base)) {
      const target: ts.Expression = unwrap(base.value);
      const member: string | undefined = ts.isPropertyAccessExpression(node)
        ? node.name.text
        : ts.isStringLiteralLike(node.argumentExpression)
          ? node.argumentExpression.text
          : undefined;
      if (ts.isObjectLiteralExpression(target)) {
        for (const property of target.properties) {
          if (
            !ts.isSpreadAssignment(property) &&
            (ts.isIdentifier(property.name) ||
              ts.isStringLiteralLike(property.name)) &&
            property.name.text === member
          ) {
            if (ts.isPropertyAssignment(property))
              return Option.some(unwrap(property.initializer));
            if (ts.isShorthandPropertyAssignment(property))
              return initializer(property.name, context);
          }
        }
      }
    }
  }
  return Option.none();
};

/**
 * Enforces shared class composition and one literal class per argument.
 * @param {RuleContext} context - The source, checker and diagnostic sink.
 * @return {void} Diagnostics for raw attributes or grouped class literals.
 */
const inspectStyles: PolicyRule = (context: RuleContext): void => {
  const inspected: Set<ts.Node> = new Set();
  /**
   * Inspects only values proven to enter class composition.
   * @param {ts.Expression} expression - An argument, condition or shared value.
   * @param {ts.Node} sourceUse - The owned use of a shared style declaration.
   * @return {void} Reports grouped literals at their actual declarations.
   */
  const inspectInput = (
    expression: ts.Expression,
    sourceUse: ts.Node = expression,
  ): void => {
    const node: ts.Expression = unwrap(expression);
    const location: ts.Node =
      node.getSourceFile() === context.sourceFile ? node : sourceUse;
    if (inspected.has(node)) return;
    inspected.add(node);
    if (ts.isStringLiteralLike(node)) {
      if (StylePolicy.whitespace.test(node.text))
        context.report(StylePolicy.rule, location, StylePolicy.tokenMessage);
    } else if (ts.isTemplateExpression(node)) {
      if (
        StylePolicy.whitespace.test(node.head.text) ||
        node.templateSpans.some((span: ts.TemplateSpan): boolean =>
          StylePolicy.whitespace.test(span.literal.text),
        )
      )
        context.report(StylePolicy.rule, location, StylePolicy.tokenMessage);
      for (const span of node.templateSpans)
        inspectInput(span.expression, location);
    } else if (ts.isArrayLiteralExpression(node)) {
      for (const element of node.elements) inspectInput(element, location);
    } else if (ts.isObjectLiteralExpression(node)) {
      for (const property of node.properties) {
        if (ts.isSpreadAssignment(property))
          inspectInput(property.expression, location);
        else if (ts.isComputedPropertyName(property.name))
          inspectInput(property.name.expression, location);
        else if (ts.isStringLiteralLike(property.name))
          inspectInput(property.name, location);
      }
    } else if (ts.isConditionalExpression(node)) {
      inspectInput(node.whenTrue, location);
      inspectInput(node.whenFalse, location);
    } else if (ts.isBinaryExpression(node)) {
      if (node.operatorToken.kind !== ts.SyntaxKind.AmpersandAmpersandToken)
        inspectInput(node.left, location);
      inspectInput(node.right, location);
    } else if (ts.isSpreadElement(node))
      inspectInput(node.expression, location);
    else if (
      ts.isCallExpression(node) &&
      Option.isSome(helperName(node.expression, context))
    ) {
      for (const argument of node.arguments) inspectInput(argument, location);
    } else {
      const value: Option.Option<ts.Expression> = initializer(node, context);
      if (Option.isSome(value)) inspectInput(value.value, location);
    }
  };
  /**
   * Requires the actual shared cn helper at every owned class property.
   * @param {ts.Node} node - The attribute or property receiving class values.
   * @param {ts.Expression} value - The class expression to validate.
   * @return {void} Reports uncomposed classes without evaluating source code.
   */
  const inspectProperty = (node: ts.Node, value: ts.Expression): void => {
    const expression: ts.Expression = unwrap(value);
    if (
      !ts.isCallExpression(expression) ||
      Option.getOrUndefined(helperName(expression.expression, context)) !==
        StylePolicy.helper
    )
      context.report(StylePolicy.rule, node, StylePolicy.helperMessage);
  };
  /**
   * Finds owned class properties and calls to real shared style helpers.
   * @param {ts.Node} node - The compiler syntax node currently inspected.
   * @return {void} Visits every child while retaining source provenance.
   */
  const visit = (node: ts.Node): void => {
    if (
      ts.isJsxAttribute(node) &&
      StylePolicy.attribute.test(node.name.getText())
    ) {
      const value: ts.JsxAttributeValue | undefined = node.initializer;
      if (value && ts.isStringLiteral(value)) inspectProperty(node, value);
      else if (value && ts.isJsxExpression(value) && value.expression)
        inspectProperty(node, value.expression);
    }
    if (
      ts.isPropertyAssignment(node) &&
      (ts.isIdentifier(node.name) || ts.isStringLiteralLike(node.name)) &&
      StylePolicy.attribute.test(node.name.text)
    )
      inspectProperty(node, node.initializer);
    if (
      ts.isShorthandPropertyAssignment(node) &&
      StylePolicy.attribute.test(node.name.text)
    ) {
      const value: Option.Option<ts.Expression> = initializer(
        node.name,
        context,
      );
      inspectProperty(
        node,
        Option.getOrElse(value, (): ts.Expression => node.name),
      );
    }
    if (
      ts.isBinaryExpression(node) &&
      node.operatorToken.kind === ts.SyntaxKind.EqualsToken &&
      ts.isPropertyAccessExpression(node.left) &&
      StylePolicy.attribute.test(node.left.name.text)
    )
      inspectProperty(node, node.right);
    if (
      ts.isCallExpression(node) &&
      Option.isSome(helperName(node.expression, context))
    ) {
      for (const argument of node.arguments) inspectInput(argument);
    }
    ts.forEachChild(node, visit);
  };
  visit(context.sourceFile);
};

export { inspectStyles };
