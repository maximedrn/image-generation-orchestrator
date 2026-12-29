import path from "node:path";
import ts from "@typescript/typescript6";
import { Option, Predicate } from "effect";
import type {
  PolicyRule,
  RuleContext,
  WorkspacePackage,
} from "#policy/main/policy/policy.types";
import {
  architectureMessages,
  architectureName,
  architectureRule,
  databaseDeclarationPattern,
  drizzleSqlDeclarationPattern,
  effectDeclarationPattern,
  leadingSqlTriviaPattern,
  sqlStatementPattern,
  trailingWildcardPattern,
} from "#policy/main/policy/architecture/architecture.constants";

/** Import provenance retained through simple local aliases and calls. */
interface ExpressionOrigin {
  readonly moduleName: string;
  readonly members: ReadonlyArray<string>;
}

/**
 * Unwraps syntax wrappers without interpreting or executing an expression.
 *
 * @param {ts.Expression} expression - The syntax expression whose behavior is
 * inspected.
 * @return {ts.Expression} The underlying unwrapped expression.
 */
const unwrapExpression = (expression: ts.Expression): ts.Expression => {
  if (
    ts.isParenthesizedExpression(expression) ||
    ts.isAsExpression(expression) ||
    ts.isTypeAssertionExpression(expression) ||
    ts.isNonNullExpression(expression) ||
    ts.isSatisfiesExpression(expression)
  ) {
    return unwrapExpression(expression.expression);
  }
  return expression;
};

/**
 * Finds the owning import declaration for a named or namespace binding.
 *
 * @param {ts.Node} node - The compiler syntax node under inspection.
 * @return {Option.Option<ts.ImportDeclaration>} The owning import, when the
 * node belongs to an import.
 */
const owningImport = (node: ts.Node): Option.Option<ts.ImportDeclaration> => {
  if (ts.isImportDeclaration(node)) return Option.some(node);
  return node.parent ? owningImport(node.parent) : Option.none();
};

/**
 * Appends one access or construction step to proven import provenance.
 *
 * @param {Option.Option<ExpressionOrigin>} origin - The proven module and
 * member access path.
 * @param {string} member - The accessed member or construction marker.
 * @return {Option.Option<ExpressionOrigin>} The import provenance with one
 * member appended.
 */
const appendOrigin = (
  origin: Option.Option<ExpressionOrigin>,
  member: string,
): Option.Option<ExpressionOrigin> => {
  return Option.map(
    origin,
    (value: ExpressionOrigin): ExpressionOrigin => ({
      moduleName: value.moduleName,
      members: [...value.members, member],
    }),
  );
};

/**
 * Reads literal module names, including compiler-proven const aliases.
 *
 * @param {ts.Expression} expression - The syntax expression whose behavior is
 * inspected.
 * @param {RuleContext} context - The compiler checker, source, and reporting
 * context.
 * @return {Option.Option<string>} The module name, when the compiler proves a
 * literal.
 */
const staticModuleName = (
  expression: ts.Expression,
  context: RuleContext,
): Option.Option<string> => {
  if (ts.isStringLiteralLike(expression)) return Option.some(expression.text);
  const type: ts.Type = context.checker.getTypeAtLocation(expression);
  return type.isStringLiteral() ? Option.some(type.value) : Option.none();
};

/**
 * Recognizes an unshadowed CommonJS module loader with one literal input.
 *
 * @param {ts.CallExpression} node - The compiler syntax node under inspection.
 * @param {RuleContext} context - The compiler checker, source, and reporting
 * context.
 * @return {Option.Option<string>} The module name from an unshadowed require
 * call.
 */
const requiredModule = (
  node: ts.CallExpression,
  context: RuleContext,
): Option.Option<string> => {
  if (
    !ts.isIdentifier(node.expression) ||
    node.expression.text !== architectureName.require
  ) {
    return Option.none();
  }
  const symbol: ts.Symbol | undefined = context.checker.getSymbolAtLocation(
    node.expression,
  );
  if (
    symbol?.declarations?.some(
      (declaration: ts.Declaration): boolean =>
        declaration.getSourceFile() === context.sourceFile,
    )
  ) {
    return Option.none();
  }
  const argument: ts.Expression | undefined =
    node.arguments[architectureName.first];
  return argument ? staticModuleName(argument, context) : Option.none();
};

/**
 * Follows compiler-resolved exports to their actual dependency declarations.
 *
 * @param {ts.Expression} expression - The selected binding or exported member.
 * @param {RuleContext} context - The compiler resolving import/export aliases.
 * @return {Option.Option<ExpressionOrigin>} The proven dependency origin.
 */
const resolvedImportOrigin = (
  expression: ts.Expression,
  context: RuleContext,
): Option.Option<ExpressionOrigin> => {
  const symbol: ts.Symbol | undefined =
    context.checker.getSymbolAtLocation(expression);
  if (Predicate.isUndefined(symbol)) return Option.none();
  const resolved: ts.Symbol =
    symbol.flags & ts.SymbolFlags.Alias
      ? context.checker.getAliasedSymbol(symbol)
      : symbol;
  const declarations: ReadonlyArray<ts.Declaration> =
    resolved.declarations ?? [];
  if (
    declarations.some((declaration: ts.Declaration): boolean =>
      effectDeclarationPattern.test(declaration.getSourceFile().fileName),
    )
  ) {
    return Option.some({
      moduleName: architectureName.effectSubmodule,
      members: declarations.some(ts.isSourceFile) ? [] : [resolved.name],
    });
  }
  if (
    resolved.name === architectureName.sql &&
    declarations.some((declaration: ts.Declaration): boolean =>
      drizzleSqlDeclarationPattern.test(declaration.getSourceFile().fileName),
    )
  ) {
    return Option.some({
      moduleName: architectureName.drizzle,
      members: [architectureName.sql],
    });
  }
  return Option.none();
};

/**
 * Resolves imports and simple aliases using the compiler's lexical symbols.
 *
 * @param {ts.Expression} expression - The syntax expression whose behavior is
 * inspected.
 * @param {RuleContext} context - The compiler checker, source, and reporting
 * context.
 * @param {ReadonlySet<ts.Node>} [visited] - The syntax nodes already followed
 * through aliases.
 * @return {Option.Option<ExpressionOrigin>} The proven module and member
 * access path.
 */
const expressionOrigin = (
  expression: ts.Expression,
  context: RuleContext,
  visited: ReadonlySet<ts.Node> = new Set(),
): Option.Option<ExpressionOrigin> => {
  const node: ts.Expression = unwrapExpression(expression);
  if (visited.has(node)) return Option.none();
  const nextVisited: Set<ts.Node> = new Set(visited);
  nextVisited.add(node);
  const resolved: Option.Option<ExpressionOrigin> = resolvedImportOrigin(
    node,
    context,
  );
  if (Option.isSome(resolved)) return resolved;
  if (ts.isPropertyAccessExpression(node)) {
    return appendOrigin(
      expressionOrigin(node.expression, context, nextVisited),
      node.name.text,
    );
  }
  if (
    ts.isElementAccessExpression(node) &&
    ts.isStringLiteralLike(node.argumentExpression)
  ) {
    return appendOrigin(
      expressionOrigin(node.expression, context, nextVisited),
      node.argumentExpression.text,
    );
  }
  if (ts.isCallExpression(node) || ts.isNewExpression(node)) {
    const required: Option.Option<string> = ts.isCallExpression(node)
      ? requiredModule(node, context)
      : Option.none();
    if (Option.isSome(required)) {
      return Option.some({ moduleName: required.value, members: [] });
    }
    if (
      ts.isCallExpression(node) &&
      ts.isPropertyAccessExpression(node.expression) &&
      node.expression.name.text === architectureName.bind
    ) {
      return expressionOrigin(node.expression.expression, context, nextVisited);
    }
    return appendOrigin(
      expressionOrigin(node.expression, context, nextVisited),
      architectureName.call,
    );
  }
  if (!ts.isIdentifier(node)) return Option.none();
  const symbol: ts.Symbol | undefined =
    context.checker.getSymbolAtLocation(node);
  const declarations: ReadonlyArray<ts.Declaration> =
    symbol?.declarations ?? [];
  for (const declaration of declarations) {
    if (nextVisited.has(declaration)) continue;
    nextVisited.add(declaration);
    if (
      ts.isImportEqualsDeclaration(declaration) &&
      ts.isExternalModuleReference(declaration.moduleReference) &&
      declaration.moduleReference.expression &&
      ts.isStringLiteralLike(declaration.moduleReference.expression)
    ) {
      return Option.some({
        moduleName: declaration.moduleReference.expression.text,
        members: [],
      });
    }
    if (
      ts.isImportSpecifier(declaration) ||
      ts.isNamespaceImport(declaration) ||
      ts.isImportClause(declaration)
    ) {
      const imported: Option.Option<ts.ImportDeclaration> =
        owningImport(declaration);
      if (
        Option.isNone(imported) ||
        !ts.isStringLiteralLike(imported.value.moduleSpecifier)
      )
        continue;
      const members: ReadonlyArray<string> = ts.isImportSpecifier(declaration)
        ? [(declaration.propertyName ?? declaration.name).text]
        : ts.isImportClause(declaration)
          ? [architectureName.defaultImport]
          : [];
      return Option.some({
        moduleName: imported.value.moduleSpecifier.text,
        members,
      });
    }
    if (ts.isVariableDeclaration(declaration) && declaration.initializer) {
      return expressionOrigin(declaration.initializer, context, nextVisited);
    }
    if (
      ts.isBindingElement(declaration) &&
      ts.isObjectBindingPattern(declaration.parent) &&
      ts.isVariableDeclaration(declaration.parent.parent) &&
      declaration.parent.parent.initializer
    ) {
      const property: ts.PropertyName | ts.BindingName =
        declaration.propertyName ?? declaration.name;
      if (ts.isIdentifier(property) || ts.isStringLiteralLike(property)) {
        return appendOrigin(
          expressionOrigin(
            declaration.parent.parent.initializer,
            context,
            nextVisited,
          ),
          property.text,
        );
      }
    }
  }
  return Option.none();
};

/**
 * Recognizes Effect run functions from root and direct submodule imports.
 *
 * @param {Option.Option<ExpressionOrigin>} origin - The proven module and
 * member access path.
 * @return {boolean} Whether the origin selects an Effect run function.
 */
const isEffectExecution = (
  origin: Option.Option<ExpressionOrigin>,
): boolean => {
  if (Option.isNone(origin)) return false;
  const members: ReadonlyArray<string> = origin.value.members;
  const method: string | undefined = members.at(architectureName.last);
  if (!method?.startsWith(architectureName.runPrefix)) return false;
  if (origin.value.moduleName === architectureName.effectSubmodule)
    return members.length === architectureName.one;
  return (
    origin.value.moduleName === architectureName.effect &&
    members.length === architectureName.two &&
    members[architectureName.first] === architectureName.effectNamespace
  );
};

/**
 * Detects valid awaitable types, including PromiseLike and union members.
 *
 * @param {ts.Type} type - The type returned by the actual compiler checker.
 * @param {RuleContext} context - The compiler checker, source, and reporting
 * context.
 * @return {boolean} Whether the compiler type is a valid awaitable value.
 */
const isPromiseType = (type: ts.Type, context: RuleContext): boolean => {
  if (type.isUnionOrIntersection()) {
    return type.types.some((member: ts.Type): boolean =>
      isPromiseType(member, context),
    );
  }
  const then: ts.Symbol | undefined = context.checker.getPropertyOfType(
    type,
    architectureName.thenMember,
  );
  if (!then) return false;
  const thenType: ts.Type = context.checker.getTypeOfSymbolAtLocation(
    then,
    context.sourceFile,
  );
  const awaited: ts.Type | undefined = context.checker.getAwaitedType(type);
  return (
    thenType.getCallSignatures().length > architectureName.first &&
    Predicate.isNotUndefined(awaited) &&
    awaited !== type
  );
};

/**
 * Checks that a supplied rejection handler is callable rather than absent.
 *
 * @param {ts.Expression | undefined} expression - The syntax expression whose
 * behavior is inspected.
 * @param {RuleContext} context - The compiler checker, source, and reporting
 * context.
 * @return {boolean} Whether the supplied rejection handler is callable.
 */
const isRejectionHandler = (
  expression: ts.Expression | undefined,
  context: RuleContext,
): boolean => {
  if (!expression) return false;
  return (
    context.checker.getTypeAtLocation(expression).getCallSignatures().length >
    architectureName.first
  );
};

/**
 * Accepts explicit terminal catch handlers and two-argument then handlers.
 *
 * @param {ts.Expression} expression - The syntax expression whose behavior is
 * inspected.
 * @param {RuleContext} context - The compiler checker, source, and reporting
 * context.
 * @return {boolean} Whether a terminal catch or then handles rejection.
 */
const handlesRejection = (
  expression: ts.Expression,
  context: RuleContext,
): boolean => {
  if (!ts.isCallExpression(expression)) return false;
  const callee: ts.Expression = unwrapExpression(expression.expression);
  const method: string | undefined = ts.isPropertyAccessExpression(callee)
    ? callee.name.text
    : ts.isElementAccessExpression(callee) &&
        ts.isStringLiteralLike(callee.argumentExpression)
      ? callee.argumentExpression.text
      : undefined;
  if (method === architectureName.catch)
    return isRejectionHandler(
      expression.arguments[architectureName.first],
      context,
    );
  if (method === architectureName.thenMember)
    return isRejectionHandler(
      expression.arguments[architectureName.one],
      context,
    );
  return false;
};

/**
 * Recognizes a cached Promise forwarded by the very next return statement.
 *
 * @param {ts.Expression} expression - The possible assignment statement.
 * @param {RuleContext} context - The checker resolving the cached binding.
 * @return {boolean} Whether the same assigned Promise is returned immediately.
 */
const returnsAssignedPromise = (
  expression: ts.Expression,
  context: RuleContext,
): boolean => {
  if (
    !ts.isBinaryExpression(expression) ||
    !ts.isIdentifier(expression.left) ||
    !(
      expression.operatorToken.kind === ts.SyntaxKind.EqualsToken ||
      expression.operatorToken.kind ===
        ts.SyntaxKind.QuestionQuestionEqualsToken
    )
  )
    return false;
  const statement: ts.Node = expression.parent;
  if (!ts.isExpressionStatement(statement) || !ts.isBlock(statement.parent))
    return false;
  const statements: ts.NodeArray<ts.Statement> = statement.parent.statements;
  const following: ts.Statement | undefined = statements.at(
    statements.indexOf(statement) + architectureName.one,
  );
  if (!following || !ts.isReturnStatement(following) || !following.expression)
    return false;
  const returned: ts.Expression = unwrapExpression(following.expression);
  const binding: ts.Symbol | undefined = context.checker.getSymbolAtLocation(
    expression.left,
  );
  return Boolean(
    binding &&
      ts.isIdentifier(returned) &&
      context.checker.getSymbolAtLocation(returned) === binding,
  );
};

/**
 * Reports promises discarded directly or within arrays and comma syntax.
 *
 * @param {ts.Expression} node - The compiler syntax node under inspection.
 * @param {RuleContext} context - The compiler checker, source, and reporting
 * context.
 * @return {void} No value; discarded promises are reported.
 */
const inspectDiscardedExpression = (
  node: ts.Expression,
  context: RuleContext,
): void => {
  const expression: ts.Expression = unwrapExpression(node);
  if (ts.isVoidExpression(expression)) return;
  if (ts.isArrayLiteralExpression(expression)) {
    for (const element of expression.elements) {
      if (!ts.isOmittedExpression(element)) {
        inspectDiscardedExpression(element, context);
      }
    }
    return;
  }
  if (
    ts.isBinaryExpression(expression) &&
    expression.operatorToken.kind === ts.SyntaxKind.CommaToken
  ) {
    inspectDiscardedExpression(expression.left, context);
    inspectDiscardedExpression(expression.right, context);
    return;
  }
  if (
    !ts.isAwaitExpression(expression) &&
    !returnsAssignedPromise(expression, context) &&
    isPromiseType(context.checker.getTypeAtLocation(expression), context) &&
    !handlesRejection(expression, context)
  ) {
    context.report(
      architectureRule.floatingPromise,
      node,
      architectureMessages.floatingPromise,
    );
  }
};

/**
 * Finds a real reference to a promise binding beyond its declaration.
 *
 * @param {ts.Identifier} name - The identifier declaring a local promise
 * variable.
 * @param {RuleContext} context - The compiler checker, source, and reporting
 * context.
 * @return {boolean} Whether another node reads the same lexical binding.
 */
const hasBindingReference = (
  name: ts.Identifier,
  context: RuleContext,
): boolean => {
  const target: ts.Symbol | undefined =
    context.checker.getSymbolAtLocation(name);
  if (Predicate.isUndefined(target)) return false;
  let referenced: boolean = false;
  /**
   * Visits identifiers until the checker finds the same lexical symbol.
   *
   * @param {ts.Node} node - The compiler syntax node under inspection.
   * @return {void} No value; child source nodes are inspected.
   */
  const visit = (node: ts.Node): void => {
    if (referenced) return;
    if (
      ts.isIdentifier(node) &&
      node !== name &&
      context.checker.getSymbolAtLocation(node) === target
    ) {
      referenced = true;
      return;
    }
    ts.forEachChild(node, visit);
  };
  visit(context.sourceFile);
  return referenced;
};

/**
 * Reports unhandled promises stored in unused, unexported local bindings.
 *
 * @param {ts.VariableDeclaration} node - The compiler syntax node under
 * inspection.
 * @param {RuleContext} context - The compiler checker, source, and reporting
 * context.
 * @return {void} No value; unused unhandled promises are reported.
 */
const inspectAbandonedPromise = (
  node: ts.VariableDeclaration,
  context: RuleContext,
): void => {
  if (!ts.isIdentifier(node.name) || !node.initializer) return;
  if (ts.getCombinedModifierFlags(node) & ts.ModifierFlags.Export) {
    return;
  }
  if (
    isPromiseType(
      context.checker.getTypeAtLocation(node.initializer),
      context,
    ) &&
    !handlesRejection(unwrapExpression(node.initializer), context) &&
    !hasBindingReference(node.name, context)
  ) {
    context.report(
      architectureRule.floatingPromise,
      node,
      architectureMessages.floatingPromise,
    );
  }
};

/**
 * Distinguishes SQL builders and imported PostgreSQL clients from JS objects.
 *
 * @param {Option.Option<ExpressionOrigin>} origin - The proven module and
 * member access path.
 * @return {boolean} Whether the import belongs to a supported database API.
 */
const isSqlOrigin = (origin: Option.Option<ExpressionOrigin>): boolean => {
  return Boolean(
    Option.isSome(origin) &&
      (origin.value.moduleName === architectureName.drizzle ||
        origin.value.moduleName.startsWith(architectureName.drizzleSubmodule) ||
        origin.value.moduleName === architectureName.pg ||
        origin.value.moduleName === architectureName.postgres),
  );
};

/**
 * Identifies Drizzle expression tags and instantiated postgres template tags.
 *
 * @param {Option.Option<ExpressionOrigin>} origin - The proven module and
 * member access path.
 * @return {boolean} Whether the tag comes from a supported SQL API.
 */
const isSqlTag = (origin: Option.Option<ExpressionOrigin>): boolean => {
  if (Option.isNone(origin)) return false;
  if (origin.value.moduleName === architectureName.postgres)
    return (
      origin.value.members.at(architectureName.last) === architectureName.call
    );
  return (
    (origin.value.moduleName === architectureName.drizzle ||
      origin.value.moduleName.startsWith(architectureName.drizzleSubmodule)) &&
    origin.value.members.at(architectureName.last) === architectureName.sql
  );
};

/**
 * Follows named declaration values before classifying static SQL prefixes.
 *
 * @param {ts.Expression} expression - A literal, alias, or object member.
 * @param {RuleContext} context - The compiler resolving source declarations.
 * @param {Set<ts.Symbol>} seen - Symbols already inspected in this chain.
 * @return {ts.Expression} The available initializer or original expression.
 */
const declarationValue = (
  expression: ts.Expression,
  context: RuleContext,
  seen: Set<ts.Symbol>,
): ts.Expression => {
  const value: ts.Expression = unwrapExpression(expression);
  const symbol: ts.Symbol | undefined =
    context.checker.getSymbolAtLocation(value);
  if (symbol && !seen.has(symbol)) {
    seen.add(symbol);
    const resolved: ts.Symbol =
      symbol.flags & ts.SymbolFlags.Alias
        ? context.checker.getAliasedSymbol(symbol)
        : symbol;
    const declarations: ReadonlyArray<ts.Declaration> =
      resolved.declarations ?? [];
    for (const declaration of declarations) {
      if (
        (ts.isVariableDeclaration(declaration) ||
          ts.isPropertyAssignment(declaration) ||
          ts.isPropertyDeclaration(declaration)) &&
        declaration.initializer
      ) {
        return declarationValue(declaration.initializer, context, seen);
      }
    }
  }
  if (
    ts.isPropertyAccessExpression(value) ||
    ts.isElementAccessExpression(value)
  ) {
    const key: Option.Option<string> = ts.isPropertyAccessExpression(value)
      ? Option.some(value.name.text)
      : staticModuleName(value.argumentExpression, context);
    const object: ts.Expression = declarationValue(
      value.expression,
      context,
      seen,
    );
    if (Option.isSome(key) && ts.isObjectLiteralExpression(object)) {
      for (const property of object.properties) {
        if (
          ts.isPropertyAssignment(property) &&
          (ts.isIdentifier(property.name) ||
            ts.isStringLiteralLike(property.name)) &&
          property.name.text === key.value
        ) {
          return declarationValue(property.initializer, context, seen);
        }
      }
    }
  }
  return value;
};

/**
 * Finds a full SQL statement at the start of an imported SQL template.
 *
 * @param {ts.TemplateLiteral} template - The SQL template whose static prefix
 * is inspected.
 * @param {RuleContext} context - The compiler checker, source, and reporting
 * context.
 * @return {boolean} Whether the static prefix starts a SQL statement.
 */
const containsSqlStatement = (
  template: ts.TemplateLiteral,
  context: RuleContext,
): boolean => {
  let text: string = ts.isNoSubstitutionTemplateLiteral(template)
    ? template.text
    : template.head.text;
  if (ts.isTemplateExpression(template)) {
    for (const span of template.templateSpans) {
      const value: ts.Expression = declarationValue(
        span.expression,
        context,
        new Set(),
      );
      if (ts.isStringLiteralLike(value)) {
        text += value.text + span.literal.text;
        continue;
      }
      const type: ts.Type = context.checker.getTypeAtLocation(value);
      if (!type.isStringLiteral()) break;
      text += type.value + span.literal.text;
    }
  }
  return sqlStatementPattern.test(
    text.replace(leadingSqlTriviaPattern, architectureName.empty),
  );
};

/**
 * Recognizes textual query inputs, including PostgreSQL query configs.
 *
 * @param {ts.Expression | undefined} expression - The syntax expression whose
 * behavior is inspected.
 * @param {RuleContext} context - The compiler checker, source, and reporting
 * context.
 * @return {boolean} Whether the argument is textual SQL or a text config.
 */
const isTextualQuery = (
  expression: ts.Expression | undefined,
  context: RuleContext,
): boolean => {
  if (!expression) return false;
  const type: ts.Type = context.checker.getTypeAtLocation(expression);
  if (type.flags & ts.TypeFlags.StringLike) return true;
  if (type.isUnion()) {
    return type.types.some((member: ts.Type): boolean =>
      Boolean(member.flags & ts.TypeFlags.StringLike),
    );
  }
  return Boolean(
    context.checker.getPropertyOfType(type, architectureName.text),
  );
};

/**
 * Uses actual method declarations when a SQL client crosses a local import.
 *
 * @param {ts.CallExpression} node - The compiler syntax node under inspection.
 * @param {RuleContext} context - The compiler checker, source, and reporting
 * context.
 * @return {boolean} Whether a database declaration defines the call.
 */
const hasDatabaseSignature = (
  node: ts.CallExpression,
  context: RuleContext,
): boolean => {
  const signature: ts.Signature | undefined =
    context.checker.getResolvedSignature(node);
  const filename: string | undefined =
    signature?.declaration?.getSourceFile().fileName;
  return Boolean(filename && databaseDeclarationPattern.test(filename));
};

/**
 * Rejects raw escapes and textual calls only for proven database APIs.
 *
 * @param {ts.CallExpression} node - The compiler syntax node under inspection.
 * @param {RuleContext} context - The compiler checker, source, and reporting
 * context.
 * @return {void} No value; disallowed textual SQL calls are reported.
 */
const inspectSqlCall = (
  node: ts.CallExpression,
  context: RuleContext,
): void => {
  const origin: Option.Option<ExpressionOrigin> = expressionOrigin(
    node.expression,
    context,
  );
  const method: string = Option.isSome(origin)
    ? (origin.value.members.at(architectureName.last) ?? architectureName.empty)
    : architectureName.empty;
  const isRawEscape: boolean =
    isSqlOrigin(origin) &&
    (method === architectureName.raw || method === architectureName.unsafe);
  const property: string | undefined = ts.isPropertyAccessExpression(
    node.expression,
  )
    ? node.expression.name.text
    : method;
  const isQueryMethod: boolean =
    property === architectureName.query ||
    property === architectureName.execute;
  const isDatabaseQuery: boolean =
    isQueryMethod &&
    (isSqlOrigin(origin) || hasDatabaseSignature(node, context)) &&
    isTextualQuery(node.arguments[architectureName.first], context);
  if (isRawEscape || isDatabaseQuery) {
    context.report(architectureRule.rawSql, node, architectureMessages.rawSql);
  }
};

/**
 * Tests path containment without confusing similarly prefixed directories.
 *
 * @param {string} directory - The directory tested for path containment.
 * @param {string} filename - The absolute source or resolved target path.
 * @return {boolean} Whether the filename lies inside the directory.
 */
const containsPath = (directory: string, filename: string): boolean => {
  const relative: string = path.relative(directory, filename);
  return (
    relative === architectureName.empty ||
    (!relative.startsWith(architectureName.parent + path.sep) &&
      relative !== architectureName.parent &&
      !path.isAbsolute(relative))
  );
};

/**
 * Finds the workspace owning an absolute source or resolved import path.
 *
 * @param {string} filename - The absolute source or resolved target path.
 * @param {RuleContext} context - The compiler checker, source, and reporting
 * context.
 * @return {Option.Option<WorkspacePackage>} The workspace owning the resolved
 * source path.
 */
const owningWorkspace = (
  filename: string,
  context: RuleContext,
): Option.Option<WorkspacePackage> => {
  return Option.fromNullable(
    context.workspaces.find((workspace: WorkspacePackage): boolean =>
      containsPath(workspace.directory, filename),
    ),
  );
};

/**
 * Matches exact and wildcard keys from the workspace's declared export map.
 *
 * @param {string} key - The requested package export subpath.
 * @param {string} exported - The declared exact or wildcard export key.
 * @return {boolean} Whether the subpath matches the public export key.
 */
const matchesPublicExport = (key: string, exported: string): boolean => {
  const wildcard: number = exported.indexOf(architectureName.wildcard);
  if (wildcard < architectureName.first) return key === exported;
  return (
    key.startsWith(exported.slice(architectureName.first, wildcard)) &&
    key.endsWith(exported.slice(wildcard + architectureName.one)) &&
    key.length >= exported.length - architectureName.one
  );
};

/**
 * Ranks exact keys, then longer pattern prefixes and longer pattern suffixes.
 *
 * @param {string} candidate - The matching export key being considered.
 * @param {string} current - The currently preferred matching export key.
 * @return {boolean} Whether the candidate has greater export specificity.
 */
const isMoreSpecificExport = (candidate: string, current: string): boolean => {
  if (candidate === current) return false;
  const candidateWildcard: number = candidate.indexOf(
    architectureName.wildcard,
  );
  const currentWildcard: number = current.indexOf(architectureName.wildcard);
  if (candidateWildcard < architectureName.first) return true;
  if (currentWildcard < architectureName.first) return false;
  return (
    candidateWildcard > currentWildcard ||
    (candidateWildcard === currentWildcard && candidate.length > current.length)
  );
};

/**
 * Selects the most specific declared export key matching a requested subpath.
 *
 * @param {string} key - The requested package export subpath.
 * @param {ReadonlyArray<string>} exportedKeys - The declared export keys.
 * @return {Option.Option<string>} The most specific matching key, if present.
 */
const mostSpecificExport = (
  key: string,
  exportedKeys: ReadonlyArray<string>,
): Option.Option<string> => {
  let preferred: Option.Option<string> = Option.none();
  for (const exported of exportedKeys) {
    if (
      matchesPublicExport(key, exported) &&
      (Option.isNone(preferred) ||
        isMoreSpecificExport(exported, preferred.value))
    ) {
      preferred = Option.some(exported);
    }
  }
  return preferred;
};

/**
 * Applies public and null-target export keys using their actual specificity.
 *
 * @param {string} key - The requested package export subpath.
 * @param {WorkspacePackage} workspace - Public and blocked manifest exports.
 * @return {boolean} Whether the most specific matching export is public.
 */
const isPublicWorkspaceExport = (
  key: string,
  workspace: WorkspacePackage,
): boolean => {
  const permitted: Option.Option<string> = mostSpecificExport(
    key,
    workspace.publicExports,
  );
  if (Option.isNone(permitted)) return false;
  const blocked: Option.Option<string> = mostSpecificExport(
    key,
    workspace.blockedExports ?? [],
  );
  return (
    Option.isNone(blocked) ||
    isMoreSpecificExport(permitted.value, blocked.value)
  );
};

/**
 * Checks public package names, private aliases, and cross-package paths.
 *
 * @param {string} specifier - The imported module name or relative target
 * path.
 * @param {RuleContext} context - The compiler checker, source, and reporting
 * context.
 * @return {boolean} Whether the import bypasses public exports.
 */
const isPrivateWorkspaceImport = (
  specifier: string,
  context: RuleContext,
): boolean => {
  const currentFilename: string = path.resolve(
    context.rootDirectory,
    context.relativePath,
  );
  const current: Option.Option<WorkspacePackage> = owningWorkspace(
    currentFilename,
    context,
  );
  for (const workspace of context.workspaces) {
    if (
      specifier === workspace.name ||
      specifier.startsWith(workspace.name + architectureName.slash)
    ) {
      const key: string =
        specifier === workspace.name
          ? architectureName.current
          : architectureName.current + specifier.slice(workspace.name.length);
      return !isPublicWorkspaceExport(key, workspace);
    }
    for (const alias of workspace.privateAliases) {
      const prefix: string = alias.replace(
        trailingWildcardPattern,
        architectureName.empty,
      );
      if (specifier.startsWith(prefix)) {
        return Option.isNone(current) || workspace !== current.value;
      }
    }
  }
  if (
    specifier.startsWith(architectureName.current) ||
    path.isAbsolute(specifier)
  ) {
    const resolved: string = path.resolve(
      path.dirname(currentFilename),
      specifier,
    );
    const target: Option.Option<WorkspacePackage> = owningWorkspace(
      resolved,
      context,
    );
    return (
      Option.isSome(target) &&
      (Option.isNone(current) || target.value !== current.value)
    );
  }
  return false;
};

/**
 * Reads module specifiers from static, dynamic, type, and require syntax.
 *
 * @param {ts.Node} node - The compiler syntax node under inspection.
 * @param {RuleContext} context - The compiler checker, source, and reporting
 * context.
 * @return {Option.Option<ts.Expression>} The static module expression from
 * import-like syntax.
 */
const importSpecifier = (
  node: ts.Node,
  context: RuleContext,
): Option.Option<ts.Expression> => {
  if (
    (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) &&
    node.moduleSpecifier &&
    ts.isStringLiteralLike(node.moduleSpecifier)
  ) {
    return Option.some(node.moduleSpecifier);
  }
  if (
    ts.isImportTypeNode(node) &&
    ts.isLiteralTypeNode(node.argument) &&
    ts.isStringLiteralLike(node.argument.literal)
  ) {
    return Option.some(node.argument.literal);
  }
  if (
    ts.isExternalModuleReference(node) &&
    node.expression &&
    ts.isStringLiteralLike(node.expression)
  ) {
    return Option.some(node.expression);
  }
  if (
    ts.isCallExpression(node) &&
    (node.expression.kind === ts.SyntaxKind.ImportKeyword ||
      Option.isSome(requiredModule(node, context)))
  ) {
    const first: ts.Expression | undefined =
      node.arguments[architectureName.first];
    if (first && Option.isSome(staticModuleName(first, context)))
      return Option.some(first);
  }
  return Option.none();
};

/**
 * Inspects architecture boundaries in one compiler-backed source traversal.
 *
 * @param {RuleContext} context - The compiler checker, source, and reporting
 * context.
 * @return {void} No value; architecture diagnostics are reported.
 */
const inspectArchitecture: PolicyRule = (context: RuleContext): void => {
  /**
   * Visits nodes while retaining the shared compiler and policy context.
   *
   * @param {ts.Node} node - The compiler syntax node under inspection.
   * @return {void} No value; child source nodes are inspected.
   */
  const visit = (node: ts.Node): void => {
    if (
      ts.isBinaryExpression(node) &&
      node.operatorToken.kind === ts.SyntaxKind.InstanceOfKeyword
    ) {
      context.report(
        architectureRule.instanceOf,
        node,
        architectureMessages.instanceOf,
      );
    }
    if (context.filePolicy.isBusiness && ts.isThrowStatement(node)) {
      context.report(
        architectureRule.businessException,
        node,
        architectureMessages.businessException,
      );
    }
    if (ts.isTryStatement(node)) {
      context.report(
        architectureRule.tryCatch,
        node,
        architectureMessages.tryCatch,
      );
    }
    if (
      ts.isObjectBindingPattern(node) ||
      ts.isArrayBindingPattern(node) ||
      (ts.isBinaryExpression(node) &&
        node.operatorToken.kind === ts.SyntaxKind.EqualsToken &&
        (ts.isObjectLiteralExpression(node.left) ||
          ts.isArrayLiteralExpression(node.left))) ||
      ((ts.isForOfStatement(node) || ts.isForInStatement(node)) &&
        (ts.isObjectLiteralExpression(node.initializer) ||
          ts.isArrayLiteralExpression(node.initializer)))
    ) {
      context.report(
        architectureRule.destructuring,
        node,
        architectureMessages.destructuring,
      );
    }
    if (ts.isExpressionStatement(node)) {
      inspectDiscardedExpression(node.expression, context);
    }
    if (ts.isVoidExpression(node)) {
      inspectDiscardedExpression(node.expression, context);
    }
    if (ts.isVariableDeclaration(node)) inspectAbandonedPromise(node, context);
    if (ts.isCallExpression(node)) {
      if (
        !context.filePolicy.isRuntimeBoundary &&
        !context.filePolicy.isTest &&
        isEffectExecution(expressionOrigin(node.expression, context))
      ) {
        context.report(
          architectureRule.effectRuntime,
          node,
          architectureMessages.effectRuntime,
        );
      }
      if (!context.filePolicy.isMigration) inspectSqlCall(node, context);
    }
    if (
      !context.filePolicy.isMigration &&
      ts.isTaggedTemplateExpression(node) &&
      isSqlTag(expressionOrigin(node.tag, context)) &&
      containsSqlStatement(node.template, context)
    ) {
      context.report(
        architectureRule.rawSql,
        node,
        architectureMessages.rawSql,
      );
    }
    const specifier: Option.Option<ts.Expression> = importSpecifier(
      node,
      context,
    );
    const moduleName: Option.Option<string> = Option.flatMap(
      specifier,
      (value: ts.Expression): Option.Option<string> =>
        staticModuleName(value, context),
    );
    if (
      Option.isSome(specifier) &&
      Option.isSome(moduleName) &&
      isPrivateWorkspaceImport(moduleName.value, context)
    ) {
      context.report(
        architectureRule.privateImport,
        specifier.value,
        architectureMessages.privateImport,
      );
    }
    ts.forEachChild(node, visit);
  };
  visit(context.sourceFile);
};

export const architectureRules: ReadonlyArray<PolicyRule> = [
  inspectArchitecture,
];
