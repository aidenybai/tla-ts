import ts from "@typescript/typescript6";
import { skipCasts } from "../context";
import { isConst, isDeclared } from "./read-state";
import { isMemberAccess } from "./skipped-writes";

/** What a value may be: the host's own, one that holds nothing of the program, a function of the program, or anything else. */
export type Origin = "host" | "plain" | "function" | "unknown";

const listDeclarations = (code: ts.Node, name: string) => {
  const declared: ts.Node[] = [];
  const visit = (node: ts.Node) => {
    if (ts.isIdentifier(node) && node.text === name && isDeclared(node)) declared.push(node.parent);
    ts.forEachChild(node, visit);
  };
  visit(code);
  return declared;
};

const isLiteral = (node: ts.Node) =>
  ts.isLiteralExpression(node) ||
  node.kind === ts.SyntaxKind.TrueKeyword ||
  node.kind === ts.SyntaxKind.FalseKeyword ||
  node.kind === ts.SyntaxKind.NullKeyword ||
  ts.isOmittedExpression(node);

const isPrimitiveOperator = (kind: ts.SyntaxKind) =>
  (kind >= ts.SyntaxKind.LessThanToken && kind <= ts.SyntaxKind.ExclamationEqualsEqualsToken) ||
  (kind >= ts.SyntaxKind.PlusToken && kind <= ts.SyntaxKind.CaretToken) ||
  (kind >= ts.SyntaxKind.PlusEqualsToken &&
    kind <= ts.SyntaxKind.GreaterThanGreaterThanGreaterThanEqualsToken) ||
  kind === ts.SyntaxKind.InKeyword ||
  kind === ts.SyntaxKind.InstanceOfKeyword;

/** Whether an expression gives a primitive whatever its operands are. */
export const isMakingPrimitive = (expression: ts.Expression): boolean => {
  const node = skipCasts(expression);
  if (ts.isConditionalExpression(node)) {
    return isMakingPrimitive(node.whenTrue) && isMakingPrimitive(node.whenFalse);
  }
  if (ts.isBinaryExpression(node)) return isPrimitiveOperator(node.operatorToken.kind);
  return (
    (isLiteral(node) && !ts.isRegularExpressionLiteral(node)) ||
    ts.isTemplateExpression(node) ||
    ts.isTypeOfExpression(node) ||
    ts.isVoidExpression(node) ||
    ts.isDeleteExpression(node) ||
    ts.isPrefixUnaryExpression(node) ||
    ts.isPostfixUnaryExpression(node)
  );
};

/** Gets where a value comes from, by the text of an expression in some code. */
export const getOrigin = (
  expression: ts.Expression,
  code: ts.Node,
  findOrigin: (name: ts.Identifier) => Origin | "skipped",
  isPrimitive: (node: ts.Expression) => boolean,
): Origin => {
  const followed = new Set<ts.Expression>();
  const join = (origins: readonly Origin[]) =>
    origins.includes("unknown") ? "unknown" : origins.includes("function") ? "function" : "plain";
  const joinAll = (nodes: readonly ts.Expression[]) => join(nodes.map(getValueOrigin));

  const getLocalOrigin = (declarations: readonly ts.Node[], name: ts.Identifier) => {
    const declaration = declarations[0];
    if (
      declarations.length === 1 &&
      ts.isVariableDeclaration(declaration) &&
      isConst(declaration) &&
      declaration.initializer !== undefined
    ) {
      return getKeptOrigin(declaration.initializer);
    }
    return isPrimitive(name) ? "plain" : "unknown";
  };

  const getKeptOrigin = (initializer: ts.Expression): Origin => {
    const origin = followed.has(initializer) ? "unknown" : getValueOrigin(initializer);
    followed.add(initializer);
    return origin;
  };

  const getPartOrigin = (part: ts.ObjectLiteralElementLike) =>
    ts.isShorthandPropertyAssignment(part)
      ? getValueOrigin(part.name)
      : ts.isPropertyAssignment(part) && !ts.isComputedPropertyName(part.name)
        ? getValueOrigin(part.initializer)
        : "unknown";

  const getValueOrigin = (value: ts.Expression): Origin => {
    const node = skipCasts(value);
    if (isLiteral(node)) return "plain";
    if (ts.isArrowFunction(node) || ts.isFunctionExpression(node)) return "function";
    if (ts.isIdentifier(node)) {
      const declarations = listDeclarations(code, node.text);
      if (declarations.length > 0) return getLocalOrigin(declarations, node);
      const origin = findOrigin(node);
      return origin === "skipped"
        ? getLocalOrigin(listDeclarations(node.getSourceFile(), node.text), node)
        : origin;
    }
    if (isPrimitive(node)) return "plain";
    if (ts.isArrayLiteralExpression(node)) return joinAll(node.elements);
    if (ts.isObjectLiteralExpression(node)) {
      return join(node.properties.map(getPartOrigin));
    }
    if (isMemberAccess(node)) {
      const origin = getValueOrigin(node.expression);
      return origin === "function" ? "unknown" : origin;
    }
    if (ts.isCallExpression(node) || ts.isNewExpression(node)) {
      const origin = getValueOrigin(node.expression);
      const given = joinAll([...(node.arguments ?? [])]);
      const isKept = given === "plain" || (given === "function" && origin === "host");
      return isKept && origin !== "function" ? origin : "unknown";
    }
    if (
      ts.isAwaitExpression(node) ||
      ts.isVoidExpression(node) ||
      ts.isPrefixUnaryExpression(node)
    ) {
      return getValueOrigin(ts.isPrefixUnaryExpression(node) ? node.operand : node.expression);
    }
    if (ts.isBinaryExpression(node)) return joinAll([node.left, node.right]);
    if (ts.isConditionalExpression(node)) return joinAll([node.whenTrue, node.whenFalse]);
    return ts.isTemplateExpression(node)
      ? joinAll(node.templateSpans.map((span) => span.expression))
      : "unknown";
  };
  return getValueOrigin(expression);
};
