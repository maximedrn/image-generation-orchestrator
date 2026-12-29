import ts from "@typescript/typescript6";
import { Option } from "effect";
import type { PolicyRule, RuleContext } from "#policy/main/policy/policy.types";
import {
  bannedMessage,
  bannedSuppressions,
  biomeTailCapture,
  closingTypeBrace,
  commentColumns,
  commentPattern,
  commentWidthRule,
  constName,
  cssHelpers,
  cssTypePattern,
  decorationPattern,
  directives,
  directiveTailCapture,
  docPrefix,
  documentationMessage,
  documentationRule,
  drizzleCorePattern,
  drizzleDeclarationBuilders,
  drizzleModule,
  drizzleRelationBuilders,
  drizzleSqlPattern,
  effectModule,
  effectSchemaNames,
  emptyText,
  expectErrorDirective,
  explanationMessage,
  explanationSeparator,
  firstIndex,
  literalMessage,
  magicLiteralRule,
  newlinePattern,
  nextDurationName,
  nextIndex,
  nextSegmentPathPattern,
  nextSegmentValues,
  openingTypeBrace,
  parameterDefaultSeparator,
  parameterNamePattern,
  parameterProseCapture,
  parameterTag,
  placeholderPattern,
  platformGlobalPathPattern,
  pluralReturnTag,
  receiverName,
  requireName,
  returnTag,
  runtimeSchemaPattern,
  schemaModulePattern,
  singleReturn,
  sqlName,
  suppressionPattern,
  suppressionRule,
  tabCharacter,
  tabColumns,
  tagPattern,
  testModifiers,
  testRegistrations,
  widthMessage,
  wordPattern,
  workerAssetNames,
  workerAssetPathPattern,
} from "#policy/main/policy/documentation/documentation.constants";
import { inspectStyles } from "#policy/main/policy/style/style.rules";

/** A real comment range between compiler tokens. */
interface SourceComment {
  readonly start: number;
  readonly end: number;
  readonly text: string;
}

/** An owned declaration and the callable contract documented there. */
interface DocumentationTarget {
  readonly owner: ts.Node;
  readonly parameters: ReadonlyArray<ts.ParameterDeclaration>;
  readonly callable: boolean;
  readonly constructor: boolean;
}

/** A documentation tag parsed from the declaration's own comment. */
interface DocumentationTag {
  readonly name: string;
  readonly type: string;
  readonly content: string;
}

/**
 * Collects real comments from trivia gaps between parsed compiler tokens.
 *
 * @param {ts.SourceFile} source - The compiler source containing trivia.
 * @return {ReadonlyArray<SourceComment>} The comments in source order.
 */
const sourceComments = (
  source: ts.SourceFile,
): ReadonlyArray<SourceComment> => {
  const tokens: ts.Node[] = [];
  /**
   * Visits compiler token leaves while skipping parsed documentation trees.
   *
   * @param {ts.Node} node - The current syntax node or lexical token.
   * @return {void} No value; source token leaves are collected.
   */
  const visit = (node: ts.Node): void => {
    if (node.kind === ts.SyntaxKind.JSDocComment) return;
    const children: ReadonlyArray<ts.Node> = node.getChildren(source);
    if (children.length === firstIndex) {
      tokens.push(node);
      return;
    }
    for (const child of children) visit(child);
  };
  visit(source);
  const comments: SourceComment[] = [];
  let previousEnd: number = firstIndex;
  for (const token of tokens) {
    const start: number = token.getStart(source);
    const gap: string = source.text.slice(previousEnd, start);
    for (const match of gap.matchAll(commentPattern)) {
      const position: number = previousEnd + (match.index ?? firstIndex);
      const matched: string = match[firstIndex] ?? emptyText;
      comments.push({
        start: position,
        end: position + matched.length,
        text: matched,
      });
    }
    previousEnd = Math.max(previousEnd, token.end);
  }
  return comments;
};

/**
 * Measures Unicode source columns with the repository's tab convention.
 *
 * @param {string} text - The source prefix ending at a comment boundary.
 * @return {number} The rendered source width in policy columns.
 */
const sourceColumns = (text: string): number => {
  let columns: number = firstIndex;
  for (const character of text) {
    columns += character === tabCharacter ? tabColumns : nextIndex;
  }
  return columns;
};

/**
 * Checks full source line widths wherever an actual comment is present.
 *
 * @param {RuleContext} context - The compiler source and diagnostics sink.
 * @param {ReadonlyArray<SourceComment>} comments - The real comment ranges.
 * @return {void} No value; wide source comments are reported.
 */
const inspectCommentWidths = (
  context: RuleContext,
  comments: ReadonlyArray<SourceComment>,
): void => {
  const starts: ReadonlyArray<number> = context.sourceFile.getLineStarts();
  const reportedLines: Set<number> = new Set();
  for (const comment of comments) {
    const firstLine: number = context.sourceFile.getLineAndCharacterOfPosition(
      comment.start,
    ).line;
    const lastLine: number = context.sourceFile.getLineAndCharacterOfPosition(
      comment.end - nextIndex,
    ).line;
    for (let line: number = firstLine; line <= lastLine; line += nextIndex) {
      const start: number = starts[line] ?? firstIndex;
      const end: number = Math.min(
        starts[line + nextIndex] ?? context.sourceFile.end,
        comment.end,
      );
      const prefix: string = context.sourceFile.text
        .slice(start, end)
        .replace(newlinePattern, emptyText);
      if (sourceColumns(prefix) <= commentColumns || reportedLines.has(line)) {
        continue;
      }
      reportedLines.add(line);
      context.reportRange(
        commentWidthRule,
        Math.max(start, comment.start),
        end - Math.max(start, comment.start),
        widthMessage,
      );
    }
  }
};

/**
 * Removes comment delimiters before inspecting directive explanations.
 *
 * @param {string} text - A source comment or the directive's tail.
 * @return {string} The remaining text without closing comment decoration.
 */
const cleanComment = (text: string): string =>
  text.replace(decorationPattern, emptyText).replace(/\*\/$/, emptyText).trim();

/**
 * Checks actual suppression directives and their own explanations.
 *
 * @param {RuleContext} context - The compiler source and diagnostics sink.
 * @param {ReadonlyArray<SourceComment>} comments - The real comment ranges.
 * @return {void} No value; invalid suppression comments are reported.
 */
const inspectSuppressions = (
  context: RuleContext,
  comments: ReadonlyArray<SourceComment>,
): void => {
  for (const comment of comments) {
    for (const match of comment.text.matchAll(suppressionPattern)) {
      const directive: string = match[nextIndex] ?? emptyText;
      const banned: boolean = bannedSuppressions.includes(directive);
      const tail: string = cleanComment(
        match[directiveTailCapture] ?? match[biomeTailCapture] ?? emptyText,
      );
      const colon: number = tail.indexOf(explanationSeparator);
      const explanation: string =
        directive === expectErrorDirective
          ? tail.replace(/^\s*:?\s*/, emptyText)
          : colon < firstIndex
            ? emptyText
            : tail.slice(colon + nextIndex).trim();
      if (!banned && explanation.length > firstIndex) continue;
      context.reportRange(
        suppressionRule,
        comment.start + (match.index ?? firstIndex),
        (match[firstIndex] ?? emptyText).length,
        banned ? bannedMessage : explanationMessage,
      );
    }
  }
};

/**
 * Checks meaningful prose while rejecting empty documentation placeholders.
 *
 * @param {string} description - The summary or tag explanation to inspect.
 * @return {boolean} Whether the text contains meaningful documentation words.
 */
const hasMeaningfulDescription = (description: string): boolean => {
  const text: string = description.trim();
  const words: ReadonlyArray<string> = text.match(wordPattern) ?? [];
  return words.length >= nextIndex && !placeholderPattern.test(text);
};

/**
 * Reads typed documentation tags without confusing nested type braces.
 *
 * @param {string} documentation - The undecorated owned documentation.
 * @return {ReadonlyArray<DocumentationTag>} Parsed names, types, and content.
 */
const documentationTags = (
  documentation: string,
): ReadonlyArray<DocumentationTag> => {
  const matches: RegExpExecArray[] = [...documentation.matchAll(tagPattern)];
  const tags: DocumentationTag[] = [];
  for (
    let index: number = firstIndex;
    index < matches.length;
    index += nextIndex
  ) {
    const match: RegExpExecArray | undefined = matches[index];
    if (!match) continue;
    const start: number =
      (match.index ?? firstIndex) + (match[firstIndex] ?? emptyText).length;
    const next: RegExpExecArray | undefined = matches[index + nextIndex];
    const raw: string = documentation.slice(start, next?.index).trim();
    let depth: number = firstIndex;
    let end: number = firstIndex;
    if (raw.startsWith(openingTypeBrace)) {
      for (
        let offset: number = firstIndex;
        offset < raw.length;
        offset += nextIndex
      ) {
        const character: string | undefined = raw[offset];
        if (character === openingTypeBrace) depth += nextIndex;
        if (character === closingTypeBrace) depth -= nextIndex;
        if (depth === firstIndex) {
          end = offset;
          break;
        }
      }
    }
    tags.push({
      name: match[nextIndex] ?? emptyText,
      type: end > firstIndex ? raw.slice(nextIndex, end).trim() : emptyText,
      content: end > firstIndex ? raw.slice(end + nextIndex).trim() : raw,
    });
  }
  return tags;
};

/**
 * Finds the variable statement that owns a binding's leading TSDoc.
 *
 * @param {ts.Node} node - The declaration whose documentation is required.
 * @return {ts.Node} The declaration's real leading comment owner.
 */
const declarationOwner = (node: ts.Node): ts.Node => {
  if (
    ts.isVariableDeclaration(node) &&
    ts.isVariableDeclarationList(node.parent) &&
    ts.isVariableStatement(node.parent.parent) &&
    node.parent.declarations[firstIndex] === node
  ) {
    return node.parent.parent;
  }
  return node;
};

/**
 * Finds callable parameters using real compiler signatures for bindings.
 *
 * @param {ts.Node} node - The binding or callable property being inspected.
 * @param {RuleContext} context - The compiler checker for this source.
 * @return {Option.Option<ReadonlyArray<ts.ParameterDeclaration>>} The inputs.
 */
const bindingParameters = (
  node: ts.Node,
  context: RuleContext,
): Option.Option<ReadonlyArray<ts.ParameterDeclaration>> => {
  const signatures: ReadonlyArray<ts.Signature> = context.checker
    .getTypeAtLocation(node)
    .getCallSignatures();
  const signature: ts.Signature | undefined = signatures[firstIndex];
  if (!signature) return Option.none();
  const parameters: ts.ParameterDeclaration[] = [];
  for (const parameter of signature.getParameters()) {
    const declaration: ts.Declaration | undefined = parameter.valueDeclaration;
    if (declaration && ts.isParameter(declaration))
      parameters.push(declaration);
  }
  return Option.some(parameters);
};

/**
 * Identifies a returned function that exposes a curried callable contract.
 *
 * @param {ts.Node} node - An anonymous function or callable type node.
 * @return {boolean} Whether the function is a returned contract.
 */
const isReturnedContract = (node: ts.Node): boolean =>
  (ts.isArrowFunction(node.parent) && node.parent.body === node) ||
  (ts.isReturnStatement(node.parent) && node.parent.expression === node) ||
  (ts.isFunctionTypeNode(node.parent) && node.parent.type === node);

/**
 * Assigns documentation to named declarations and meaningful contracts.
 *
 * @param {ts.Node} node - The syntax node to classify.
 * @param {RuleContext} context - The compiler checker for derived callables.
 * @return {Option.Option<DocumentationTarget>} The owned documentation.
 */
const documentationTarget = (
  node: ts.Node,
  context: RuleContext,
): Option.Option<DocumentationTarget> => {
  if (ts.isClassDeclaration(node) && node.name) {
    return Option.some({
      owner: node,
      parameters: [],
      callable: false,
      constructor: false,
    });
  }
  if (
    (ts.isFunctionDeclaration(node) && node.name) ||
    ts.isMethodDeclaration(node) ||
    ts.isMethodSignature(node) ||
    ts.isGetAccessorDeclaration(node) ||
    ts.isSetAccessorDeclaration(node) ||
    ts.isConstructorDeclaration(node) ||
    ts.isCallSignatureDeclaration(node) ||
    ts.isConstructSignatureDeclaration(node)
  ) {
    return Option.some({
      owner: node,
      parameters: node.parameters,
      callable: true,
      constructor: ts.isConstructorDeclaration(node),
    });
  }
  if (ts.isArrowFunction(node) || ts.isFunctionExpression(node)) {
    const parent: ts.Node = node.parent;
    if (
      ts.isVariableDeclaration(parent) ||
      ts.isPropertyAssignment(parent) ||
      ts.isPropertyDeclaration(parent)
    ) {
      return Option.some({
        owner: declarationOwner(parent),
        parameters: node.parameters,
        callable: true,
        constructor: false,
      });
    }
    if (
      (ts.isFunctionExpression(node) && node.name) ||
      isReturnedContract(node)
    ) {
      return Option.some({
        owner: node,
        parameters: node.parameters,
        callable: true,
        constructor: false,
      });
    }
  }
  if (ts.isFunctionTypeNode(node)) {
    if (ts.isParenthesizedTypeNode(node.parent)) {
      let owner: ts.Node = node.parent;
      while (ts.isParenthesizedTypeNode(owner.parent)) owner = owner.parent;
      return Option.some({
        owner,
        parameters: node.parameters,
        callable: true,
        constructor: false,
      });
    }
    const parent: ts.Node = node.parent;
    const owner: ts.Node =
      ts.isTypeAliasDeclaration(parent) ||
      ts.isPropertySignature(parent) ||
      ts.isPropertyDeclaration(parent) ||
      ts.isVariableDeclaration(parent)
        ? declarationOwner(parent)
        : node;
    return Option.some({
      owner,
      parameters: node.parameters,
      callable: true,
      constructor: false,
    });
  }
  if (
    ts.isVariableDeclaration(node) ||
    ts.isPropertySignature(node) ||
    ts.isPropertyAssignment(node) ||
    ts.isPropertyDeclaration(node)
  ) {
    if (
      ts.isVariableDeclaration(node) &&
      ts.isVariableDeclarationList(node.parent) &&
      (ts.isForOfStatement(node.parent.parent) ||
        ts.isForInStatement(node.parent.parent))
    ) {
      return Option.none();
    }
    if (
      (ts.isVariableDeclaration(node) ||
        ts.isPropertyDeclaration(node) ||
        ts.isPropertyAssignment(node)) &&
      node.initializer &&
      (ts.isArrowFunction(node.initializer) ||
        ts.isFunctionExpression(node.initializer))
    ) {
      return Option.none();
    }
    if (
      !ts.isPropertyAssignment(node) &&
      node.type &&
      ts.isFunctionTypeNode(node.type)
    )
      return Option.none();
    const parameters: Option.Option<ReadonlyArray<ts.ParameterDeclaration>> =
      bindingParameters(node, context);
    if (Option.isSome(parameters)) {
      return Option.some({
        owner: declarationOwner(node),
        parameters: parameters.value,
        callable: true,
        constructor: false,
      });
    }
  }
  return Option.none();
};

/**
 * Checks typed parameter names against the callable's actual parameters.
 *
 * @param {ReadonlyArray<DocumentationTag>} tags - The owned documentation tags.
 * @param {ReadonlyArray<ts.ParameterDeclaration>} parameters - The inputs.
 * @return {boolean} Whether required names and all provided tags are valid.
 */
const validParameters = (
  tags: ReadonlyArray<DocumentationTag>,
  parameters: ReadonlyArray<ts.ParameterDeclaration>,
): boolean => {
  const names: Set<string> = new Set();
  const required: Set<string> = new Set();
  for (const parameter of parameters) {
    const name: string = parameter.name.getText().replace(/\s+/g, emptyText);
    if (name === receiverName) continue;
    names.add(name);
    if (!parameter.questionToken && !parameter.initializer) required.add(name);
  }
  const documented: Set<string> = new Set();
  for (const tag of tags.filter(
    (candidate: DocumentationTag): boolean => candidate.name === parameterTag,
  )) {
    const match: RegExpExecArray | null = parameterNamePattern.exec(
      tag.content,
    );
    const rawName: string = match?.[nextIndex] ?? emptyText;
    const bindingName: string = rawName.replace(/\s+/g, emptyText);
    const name: string = names.has(bindingName)
      ? bindingName
      : (rawName
          .replace(/^\[|\]$/g, emptyText)
          .split(parameterDefaultSeparator)[firstIndex] ?? emptyText);
    if (
      !tag.type ||
      !names.has(name) ||
      documented.has(name) ||
      !hasMeaningfulDescription(match?.[parameterProseCapture] ?? emptyText)
    ) {
      return false;
    }
    documented.add(name);
  }
  return [...required].every((name: string): boolean => documented.has(name));
};

/**
 * Checks a declaration's own TSDoc without borrowing ancestor summaries.
 *
 * @param {DocumentationTarget} target - The named or returned contract.
 * @param {ReadonlyArray<SourceComment>} comments - The real source comments.
 * @param {RuleContext} context - The compiler source and diagnostics sink.
 * @return {boolean} Whether the entire owned documentation is valid.
 */
const validDocumentation = (
  target: DocumentationTarget,
  comments: ReadonlyArray<SourceComment>,
  context: RuleContext,
): boolean => {
  const start: number = target.owner.getStart(context.sourceFile);
  const comment: SourceComment | undefined = [...comments]
    .reverse()
    .find(
      (candidate: SourceComment): boolean =>
        candidate.start >= target.owner.getFullStart() &&
        candidate.end <= start &&
        candidate.text.startsWith(docPrefix) &&
        context.sourceFile.text.slice(candidate.end, start).trim() ===
          emptyText,
    );
  if (!comment) return false;
  const text: string = cleanComment(comment.text);
  const summary: string = text.split(/@[A-Za-z]/)[firstIndex] ?? emptyText;
  if (!hasMeaningfulDescription(summary)) return false;
  if (!target.callable) return true;
  const tags: ReadonlyArray<DocumentationTag> = documentationTags(text);
  const returns: ReadonlyArray<DocumentationTag> = tags.filter(
    (tag: DocumentationTag): boolean => tag.name === returnTag,
  );
  return (
    validParameters(tags, target.parameters) &&
    !tags.some(
      (tag: DocumentationTag): boolean => tag.name === pluralReturnTag,
    ) &&
    (target.constructor ||
      (returns.length === singleReturn &&
        returns.every(
          (tag: DocumentationTag): boolean =>
            tag.type.length > firstIndex &&
            hasMeaningfulDescription(tag.content),
        )))
  );
};

/**
 * Checks each named callable and class once at its actual source owner.
 *
 * @param {RuleContext} context - The compiler source and diagnostics sink.
 * @param {ReadonlyArray<SourceComment>} comments - The real source comments.
 * @return {void} No value; invalid declaration documentation is reported.
 */
const inspectDocumentation = (
  context: RuleContext,
  comments: ReadonlyArray<SourceComment>,
): void => {
  const inspected: Set<ts.Node> = new Set();
  /**
   * Visits declarations and assigns their own callable documentation.
   *
   * @param {ts.Node} node - The current syntax node.
   * @return {void} No value; declaration documentation is checked.
   */
  const visit = (node: ts.Node): void => {
    const target: Option.Option<DocumentationTarget> = documentationTarget(
      node,
      context,
    );
    if (Option.isSome(target) && !inspected.has(target.value.owner)) {
      inspected.add(target.value.owner);
      if (!validDocumentation(target.value, comments, context)) {
        context.report(
          documentationRule,
          target.value.owner,
          documentationMessage,
        );
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(context.sourceFile);
};

/**
 * Reads an identifier or property name from a call expression.
 *
 * @param {ts.Expression} expression - The expression selecting a callable.
 * @return {string} The final callable name, if it has one.
 */
const expressionName = (expression: ts.Expression): string =>
  ts.isIdentifier(expression)
    ? expression.text
    : ts.isPropertyAccessExpression(expression)
      ? expression.name.text
      : emptyText;

/**
 * Finds the import declaration owning a compiler symbol declaration.
 *
 * @param {ts.Node} declaration - The compiler symbol's source declaration.
 * @return {Option.Option<ts.ImportDeclaration>} The actual owning import.
 */
const owningImport = (
  declaration: ts.Node,
): Option.Option<ts.ImportDeclaration> => {
  let current: ts.Node | undefined = declaration;
  while (current && !ts.isSourceFile(current)) {
    if (ts.isImportDeclaration(current)) return Option.some(current);
    current = current.parent;
  }
  return Option.none();
};

/**
 * Identifies schema constructors through actual imported symbol bindings.
 *
 * @param {ts.Expression} expression - The constructor or chained builder.
 * @param {RuleContext} context - The checker resolving imported aliases.
 * @param {ReadonlySet<ts.Symbol>} [visited] - The previously resolved aliases.
 * @param {string} [member] - The selected namespace declaration builder.
 * @return {boolean} Whether the expression comes from a schema API.
 */
const isSchemaExpression = (
  expression: ts.Expression,
  context: RuleContext,
  visited: ReadonlySet<ts.Symbol> = new Set(),
  member: string = emptyText,
): boolean => {
  if (ts.isPropertyAccessExpression(expression)) {
    return (
      !runtimeSchemaPattern.test(expression.name.text) &&
      isSchemaExpression(
        expression.expression,
        context,
        visited,
        expression.name.text,
      )
    );
  }
  if (ts.isCallExpression(expression)) {
    return isSchemaExpression(expression.expression, context, visited);
  }
  if (!ts.isIdentifier(expression)) return false;
  const symbol: ts.Symbol | undefined =
    context.checker.getSymbolAtLocation(expression);
  if (!symbol || visited.has(symbol)) return false;
  const nextVisited: Set<ts.Symbol> = new Set(visited);
  nextVisited.add(symbol);
  const declarations: ReadonlyArray<ts.Declaration> = symbol.declarations ?? [];
  for (const declaration of declarations) {
    if (ts.isVariableDeclaration(declaration) && declaration.initializer) {
      if (
        isSchemaExpression(
          declaration.initializer,
          context,
          nextVisited,
          member,
        )
      ) {
        return true;
      }
    }
    const imported: Option.Option<ts.ImportDeclaration> =
      owningImport(declaration);
    if (
      Option.isNone(imported) ||
      !ts.isStringLiteral(imported.value.moduleSpecifier)
    )
      continue;
    const importedName: string = ts.isImportSpecifier(declaration)
      ? (declaration.propertyName ?? declaration.name).text
      : ts.isNamespaceImport(declaration)
        ? member
        : expression.text;
    const module: string = imported.value.moduleSpecifier.text;
    if (runtimeSchemaPattern.test(importedName)) continue;
    if (
      schemaModulePattern.test(module) ||
      (module === effectModule && effectSchemaNames.includes(importedName)) ||
      (module === drizzleModule &&
        drizzleRelationBuilders.includes(importedName)) ||
      (drizzleCorePattern.test(module) &&
        drizzleDeclarationBuilders.includes(importedName))
    ) {
      return true;
    }
  }
  return false;
};

/**
 * Identifies actual imported SQL tags while preserving namespace ownership.
 *
 * @param {ts.Expression} expression - The tag or its local imported alias.
 * @param {RuleContext} context - The checker resolving actual imports.
 * @param {ReadonlySet<ts.Symbol>} [visited] - The previously resolved aliases.
 * @param {string} [member] - The selected namespace member, when present.
 * @return {boolean} Whether the tag is the actual Drizzle SQL builder.
 */
const isSqlFragmentTag = (
  expression: ts.Expression,
  context: RuleContext,
  visited: ReadonlySet<ts.Symbol> = new Set(),
  member: string = emptyText,
): boolean => {
  if (ts.isPropertyAccessExpression(expression)) {
    return (
      expression.name.text === sqlName &&
      isSqlFragmentTag(expression.expression, context, visited, sqlName)
    );
  }
  if (!ts.isIdentifier(expression)) return false;
  const symbol: ts.Symbol | undefined =
    context.checker.getSymbolAtLocation(expression);
  if (!symbol || visited.has(symbol)) return false;
  const nextVisited: Set<ts.Symbol> = new Set(visited);
  nextVisited.add(symbol);
  const declarations: ReadonlyArray<ts.Declaration> = symbol.declarations ?? [];
  for (const declaration of declarations) {
    if (
      ts.isVariableDeclaration(declaration) &&
      declaration.initializer &&
      isSqlFragmentTag(declaration.initializer, context, nextVisited, member)
    ) {
      return true;
    }
    const imported: Option.Option<ts.ImportDeclaration> =
      owningImport(declaration);
    if (
      Option.isNone(imported) ||
      !ts.isStringLiteral(imported.value.moduleSpecifier)
    )
      continue;
    const importedName: string = ts.isImportSpecifier(declaration)
      ? (declaration.propertyName ?? declaration.name).text
      : ts.isNamespaceImport(declaration)
        ? member
        : emptyText;
    if (
      importedName === sqlName &&
      drizzleSqlPattern.test(imported.value.moduleSpecifier.text)
    ) {
      return true;
    }
  }
  return false;
};

/**
 * Identifies test registration calls while preserving argument ownership.
 *
 * @param {ts.Expression} expression - The registration or modifier chain.
 * @return {boolean} Whether this expression registers a test or suite.
 */
const isTestRegistration = (expression: ts.Expression): boolean => {
  if (ts.isIdentifier(expression))
    return testRegistrations.includes(expression.text);
  if (ts.isPropertyAccessExpression(expression)) {
    return (
      testModifiers.includes(expression.name.text) &&
      isTestRegistration(expression.expression)
    );
  }
  return (
    ts.isCallExpression(expression) && isTestRegistration(expression.expression)
  );
};

/**
 * Recognizes literal nodes covered by the extraction policy.
 *
 * @param {ts.Node} node - The compiler syntax node being inspected.
 * @return {boolean} Whether the node carries a runtime string or number.
 */
const isPolicyLiteral = (node: ts.Node): boolean =>
  ts.isStringLiteral(node) ||
  ts.isNoSubstitutionTemplateLiteral(node) ||
  ts.isNumericLiteral(node) ||
  ts.isBigIntLiteral(node) ||
  (ts.isTemplateExpression(node) &&
    (node.head.text.length > firstIndex ||
      node.templateSpans.some(
        (span: ts.TemplateSpan): boolean =>
          span.literal.text.length > firstIndex,
      )));

/**
 * Recognizes a pure literal data path without crossing runtime operations.
 *
 * @param {ts.Node} node - The current child in a declaration initializer.
 * @param {ts.Node} parent - Its containing expression or declaration.
 * @return {boolean} Whether the parent merely wraps declarative data.
 */
const isDataWrapper = (node: ts.Node, parent: ts.Node): boolean =>
  ts.isObjectLiteralExpression(parent) ||
  ts.isArrayLiteralExpression(parent) ||
  (ts.isPropertyAssignment(parent) && parent.initializer === node) ||
  ts.isParenthesizedExpression(parent) ||
  ts.isSatisfiesExpression(parent) ||
  (ts.isAsExpression(parent) && parent.type.getText() === constName) ||
  (ts.isPrefixUnaryExpression(parent) &&
    (parent.operator === ts.SyntaxKind.MinusToken ||
      parent.operator === ts.SyntaxKind.PlusToken));

/**
 * Identifies genuine platform constructors without following local aliases.
 *
 * @param {ts.Expression} expression - The constructor used by source code.
 * @param {RuleContext} context - The compiler checker for this source.
 * @return {boolean} Whether every declaration belongs to a platform library.
 */
const isPlatformConstructor = (
  expression: ts.Expression,
  context: RuleContext,
): boolean => {
  if (!ts.isIdentifier(expression)) return false;
  const declarations: ReadonlyArray<ts.Declaration> =
    context.checker.getSymbolAtLocation(expression)?.declarations ?? [];
  return (
    declarations.length > firstIndex &&
    declarations.every((declaration: ts.Declaration): boolean =>
      platformGlobalPathPattern.test(declaration.getSourceFile().fileName),
    )
  );
};

/**
 * Preserves the direct worker URL syntax required by module bundlers.
 *
 * @param {ts.Node} literal - The candidate relative worker module path.
 * @param {RuleContext} context - The compiler checker for platform origins.
 * @return {boolean} Whether the literal is a static worker asset import.
 */
const isWorkerAssetLiteral = (
  literal: ts.Node,
  context: RuleContext,
): boolean => {
  if (
    !ts.isStringLiteral(literal) ||
    !workerAssetPathPattern.test(literal.text)
  )
    return false;
  const url: ts.Node = literal.parent;
  if (
    !ts.isNewExpression(url) ||
    !ts.isIdentifier(url.expression) ||
    url.expression.text !== workerAssetNames.url ||
    url.arguments?.[firstIndex] !== literal ||
    !isPlatformConstructor(url.expression, context)
  )
    return false;
  const base: ts.Expression | undefined = url.arguments[nextIndex];
  if (
    !base ||
    !ts.isPropertyAccessExpression(base) ||
    base.name.text !== workerAssetNames.location ||
    !ts.isMetaProperty(base.expression) ||
    base.expression.keywordToken !== ts.SyntaxKind.ImportKeyword ||
    base.expression.name.text !== workerAssetNames.meta
  )
    return false;
  const worker: ts.Node = url.parent;
  return (
    ts.isNewExpression(worker) &&
    ts.isIdentifier(worker.expression) &&
    workerAssetNames.workers.some(
      (name: string): boolean => name === worker.expression.getText(),
    ) &&
    worker.arguments?.[firstIndex] === url &&
    isPlatformConstructor(worker.expression, context)
  );
};

/**
 * Preserves only direct configuration exports parsed statically by Next.
 *
 * @param {ts.Node} literal - The candidate segment configuration value.
 * @param {RuleContext} context - The actual application module path.
 * @return {boolean} Whether Next owns this direct scalar export contract.
 */
const isNextSegmentLiteral = (
  literal: ts.Node,
  context: RuleContext,
): boolean => {
  if (!nextSegmentPathPattern.test(context.relativePath)) return false;
  const declaration: ts.Node = literal.parent;
  if (
    !ts.isVariableDeclaration(declaration) ||
    declaration.initializer !== literal ||
    !ts.isIdentifier(declaration.name)
  )
    return false;
  const name: string = declaration.name.text;
  if (
    !(ts.isNumericLiteral(literal) && name === nextDurationName) &&
    !(
      ts.isStringLiteral(literal) &&
      Object.hasOwn(nextSegmentValues, name) &&
      nextSegmentValues[name]?.includes(literal.text)
    )
  )
    return false;
  const list: ts.Node = declaration.parent;
  if (!ts.isVariableDeclarationList(list) || !(list.flags & ts.NodeFlags.Const))
    return false;
  const statement: ts.Node = list.parent;
  return (
    ts.isVariableStatement(statement) &&
    ts.isSourceFile(statement.parent) &&
    Boolean(
      statement.modifiers?.some(
        (modifier: ts.ModifierLike): boolean =>
          modifier.kind === ts.SyntaxKind.ExportKeyword,
      ),
    )
  );
};

/**
 * Checks context-specific exceptions before requiring a named literal.
 *
 * @param {ts.Node} literal - The string or numeric source literal.
 * @param {RuleContext} context - The compiler source and approved profiles.
 * @return {boolean} Whether the literal belongs to an approved declaration.
 */
const allowsLiteral = (literal: ts.Node, context: RuleContext): boolean => {
  const parent: ts.Node = literal.parent;
  if (
    isWorkerAssetLiteral(literal, context) ||
    isNextSegmentLiteral(literal, context)
  )
    return true;
  if (
    ts.isImportDeclaration(parent) ||
    ts.isImportAttribute(parent) ||
    ts.isExportDeclaration(parent) ||
    ts.isExternalModuleReference(parent) ||
    (ts.isModuleDeclaration(parent) && parent.name === literal) ||
    ts.isLiteralTypeNode(parent) ||
    ((ts.isPropertyAssignment(parent) ||
      ts.isPropertySignature(parent) ||
      ts.isPropertyDeclaration(parent) ||
      ts.isMethodDeclaration(parent) ||
      ts.isEnumMember(parent)) &&
      parent.name === literal)
  ) {
    return true;
  }
  if (
    ts.isExpressionStatement(parent) &&
    ts.isStringLiteral(literal) &&
    directives.includes(literal.text)
  ) {
    return true;
  }
  if (ts.isCallExpression(parent) && parent.arguments[firstIndex] === literal) {
    if (
      parent.expression.kind === ts.SyntaxKind.ImportKeyword ||
      (ts.isIdentifier(parent.expression) &&
        parent.expression.text === requireName &&
        !context.checker
          .getSymbolAtLocation(parent.expression)
          ?.declarations?.some(
            (declaration: ts.Declaration): boolean =>
              declaration.getSourceFile() === context.sourceFile,
          )) ||
      (context.filePolicy.isTest && isTestRegistration(parent.expression))
    ) {
      return true;
    }
  }
  if (ts.isJsxAttribute(parent)) return true;
  if (
    context.filePolicy.allowsLiterals &&
    ts.isTaggedTemplateExpression(parent) &&
    parent.template === literal &&
    isSqlFragmentTag(parent.tag, context)
  ) {
    return true;
  }
  if (
    ts.isTaggedTemplateExpression(parent) &&
    cssHelpers.includes(expressionName(parent.tag))
  ) {
    return true;
  }
  let current: ts.Node = literal;
  let dataPath: boolean = true;
  while (current.parent && !ts.isSourceFile(current.parent)) {
    const ancestor: ts.Node = current.parent;
    if (ts.isImportTypeNode(ancestor)) return true;
    if (ts.isFunctionLike(ancestor)) return false;
    if (ts.isCallExpression(ancestor)) {
      if (dataPath && isSchemaExpression(ancestor.expression, context))
        return true;
      if (
        dataPath &&
        ts.isStringLiteral(literal) &&
        cssHelpers.includes(expressionName(ancestor.expression))
      ) {
        return true;
      }
    }
    if (dataPath && ts.isAsExpression(ancestor)) {
      if (ancestor.type.getText(context.sourceFile) === constName) {
        let dataExpression: ts.Expression = ancestor.expression;
        while (
          ts.isParenthesizedExpression(dataExpression) ||
          ts.isSatisfiesExpression(dataExpression)
        )
          dataExpression = dataExpression.expression;
        if (
          ts.isObjectLiteralExpression(dataExpression) ||
          ts.isArrayLiteralExpression(dataExpression)
        )
          return true;
      }
    }
    if (dataPath && ts.isSatisfiesExpression(ancestor)) {
      if (
        ts.isStringLiteral(literal) &&
        cssTypePattern.test(ancestor.type.getText(context.sourceFile))
      ) {
        return true;
      }
    }
    if (
      dataPath &&
      (ts.isStringLiteral(literal) ||
        ts.isNoSubstitutionTemplateLiteral(literal) ||
        ts.isTemplateExpression(literal)) &&
      ts.isJsxExpression(ancestor) &&
      ts.isJsxAttribute(ancestor.parent)
    ) {
      return true;
    }
    if (
      ts.isVariableDeclaration(ancestor) &&
      ancestor.initializer === current
    ) {
      if (
        dataPath &&
        ancestor.type &&
        cssTypePattern.test(ancestor.type.getText(context.sourceFile))
      ) {
        return true;
      }
      return dataPath && context.filePolicy.allowsLiterals;
    }
    if (
      dataPath &&
      context.filePolicy.allowsLiterals &&
      ((ts.isPropertyDeclaration(ancestor) &&
        ancestor.initializer === current) ||
        (ts.isParameter(ancestor) && ancestor.initializer === current) ||
        (ts.isEnumMember(ancestor) && ancestor.initializer === current))
    ) {
      return true;
    }
    dataPath =
      dataPath &&
      (isDataWrapper(current, ancestor) ||
        (ts.isTaggedTemplateExpression(ancestor) &&
          context.filePolicy.allowsLiterals &&
          isSqlFragmentTag(ancestor.tag, context)));
    current = ancestor;
  }
  return false;
};

/**
 * Checks runtime string and number values against declaration exceptions.
 *
 * @param {RuleContext} context - The compiler source and diagnostics sink.
 * @return {void} No value; runtime magic literals are reported.
 */
const inspectLiterals = (context: RuleContext): void => {
  /**
   * Visits source literals while leaving comments and JSX text to the parser.
   *
   * @param {ts.Node} node - The current compiler syntax node.
   * @return {void} No value; disallowed source literals are reported.
   */
  const visit = (node: ts.Node): void => {
    if (isPolicyLiteral(node) && !allowsLiteral(node, context)) {
      context.report(magicLiteralRule, node, literalMessage);
    }
    ts.forEachChild(node, visit);
  };
  visit(context.sourceFile);
};

/**
 * Inspects documentation, real comments, suppressions, and runtime literals.
 *
 * @param {RuleContext} context - The compiler source and diagnostics sink.
 * @return {void} No value; policy violations are collected by the runner.
 */
const inspectDocumentationPolicies = (context: RuleContext): void => {
  const comments: ReadonlyArray<SourceComment> = sourceComments(
    context.sourceFile,
  );
  inspectCommentWidths(context, comments);
  inspectSuppressions(context, comments);
  inspectDocumentation(context, comments);
  inspectLiterals(context);
};

const documentationRules: ReadonlyArray<PolicyRule> = [
  inspectDocumentationPolicies,
  inspectStyles,
];

export { documentationRules, isSchemaExpression };
