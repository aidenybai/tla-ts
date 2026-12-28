import ts from "@typescript/typescript6";
import { isPrimitiveType } from "../proof-domains";

const PURE_GLOBALS = new Set(["Math", "Number"]);

const CONSTANTS = new Set(["undefined", "NaN", "Infinity"]);

const getContextField = (node: ts.Expression, spec: ts.Node, checker: ts.TypeChecker) => {
  const declaration = checker.getSymbolAtLocation(node)?.valueDeclaration;
  if (declaration === undefined || !ts.isBindingElement(declaration)) return undefined;
  const parameter = declaration.parent.parent;
  return ts.isParameter(parameter) && parameter.parent === spec
    ? (declaration.propertyName ?? declaration.name).getText()
    : undefined;
};

export const listSettledAssumptions = (spec: ts.Node, checker: ts.TypeChecker) => {
  const isGlobal = (node: ts.Identifier) =>
    checker
      .getSymbolAtLocation(node)
      ?.declarations?.every((declaration) => declaration.getSourceFile().isDeclarationFile) ??
    false;

  const isArgument = (node: ts.Identifier) => {
    let declaration: ts.Node | undefined = checker.getSymbolAtLocation(node)?.valueDeclaration;
    while (declaration !== undefined && !ts.isParameter(declaration)) {
      if (ts.isBindingElement(declaration) && declaration.initializer !== undefined) return false;
      if (
        !ts.isBindingElement(declaration) &&
        !ts.isObjectBindingPattern(declaration) &&
        !ts.isArrayBindingPattern(declaration)
      ) {
        return false;
      }
      declaration = declaration.parent;
    }
    return declaration?.parent === spec && declaration.initializer === undefined;
  };

  const isSettled = (node: ts.Expression): boolean => {
    if (ts.isParenthesizedExpression(node)) return isSettled(node.expression);
    if (ts.isLiteralExpression(node)) return !ts.isRegularExpressionLiteral(node);
    if (
      node.kind === ts.SyntaxKind.TrueKeyword ||
      node.kind === ts.SyntaxKind.FalseKeyword ||
      node.kind === ts.SyntaxKind.NullKeyword
    ) {
      return true;
    }
    if (ts.isPrefixUnaryExpression(node)) {
      return (
        node.operator !== ts.SyntaxKind.PlusPlusToken &&
        node.operator !== ts.SyntaxKind.MinusMinusToken &&
        isSettled(node.operand)
      );
    }
    if (ts.isTypeOfExpression(node)) return isSettled(node.expression);
    if (ts.isBinaryExpression(node)) {
      return (
        (node.operatorToken.kind < ts.SyntaxKind.FirstAssignment ||
          node.operatorToken.kind > ts.SyntaxKind.LastAssignment) &&
        isSettled(node.left) &&
        isSettled(node.right)
      );
    }
    if (ts.isConditionalExpression(node)) {
      return isSettled(node.condition) && isSettled(node.whenTrue) && isSettled(node.whenFalse);
    }
    if (ts.isIdentifier(node)) {
      return CONSTANTS.has(node.text)
        ? isGlobal(node) || node.text === "undefined"
        : isArgument(node) && isPrimitiveType(checker.getTypeAtLocation(node));
    }
    if (ts.isElementAccessExpression(node)) {
      const isArgumentList = getContextField(node.expression, spec, checker) === "args";
      return (
        (isArgumentList || isSettled(node.expression)) &&
        isSettled(node.argumentExpression) &&
        isPrimitiveType(checker.getTypeAtLocation(node))
      );
    }
    if (ts.isPropertyAccessExpression(node)) {
      return isSettled(node.expression) && isPrimitiveType(checker.getTypeAtLocation(node));
    }
    if (!ts.isCallExpression(node)) return false;
    const callee = node.expression;
    if (getContextField(callee, spec, checker) === "pre") {
      return isPrimitiveType(checker.getTypeAtLocation(node));
    }
    return (
      ts.isPropertyAccessExpression(callee) &&
      callee.name.text !== "random" &&
      ((ts.isIdentifier(callee.expression) &&
        PURE_GLOBALS.has(callee.expression.text) &&
        isGlobal(callee.expression)) ||
        isSettled(callee.expression)) &&
      node.arguments.every(isSettled)
    );
  };

  const settled = new Set<string>();
  const visit = (node: ts.Node): void => {
    if (
      ts.isCallExpression(node) &&
      ts.isIdentifier(node.expression) &&
      node.expression.text === "$tlaAssume" &&
      ts.isStringLiteral(node.arguments[1])
    ) {
      const fact = node.arguments[0];
      const body = ts.isArrowFunction(fact) ? fact.body : fact;
      if (!ts.isBlock(body) && isSettled(body)) settled.add(node.arguments[1].text);
    }
    ts.forEachChild(node, visit);
  };
  visit(spec);
  return settled;
};
