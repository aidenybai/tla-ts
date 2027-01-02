import ts from "@typescript/typescript6";
import { getPresent } from "../../get-present";

const Kind = ts.SyntaxKind;

const READING_METHODS = new Set([
  "concat",
  "every",
  "filter",
  "find",
  "forEach",
  "includes",
  "map",
  "reduce",
  "slice",
  "some",
]);

const READING_PARENTS = new Set<ts.SyntaxKind>([
  Kind.ArrayLiteralExpression,
  Kind.ArrowFunction,
  Kind.BinaryExpression,
  Kind.CaseClause,
  Kind.ConditionalExpression,
  Kind.ElementAccessExpression,
  Kind.ExpressionStatement,
  Kind.IfStatement,
  Kind.PrefixUnaryExpression,
  Kind.PropertyAccessExpression,
  Kind.PropertyAssignment,
  Kind.ReturnStatement,
  Kind.SwitchStatement,
  Kind.TemplateSpan,
  Kind.TypeOfExpression,
  Kind.VariableDeclaration,
]);

export const isAssignment = (kind: ts.SyntaxKind) =>
  kind >= Kind.FirstAssignment && kind <= Kind.LastAssignment;

export const getSymbol = (checker: ts.TypeChecker, node: ts.Identifier) =>
  ts.isShorthandPropertyAssignment(node.parent) && node.parent.name === node
    ? checker.getShorthandAssignmentValueSymbol(node.parent)
    : checker.getSymbolAtLocation(node);

export const isInTarget = (node: ts.Node): boolean => {
  let current = node;
  for (;;) {
    const parent = current.parent;
    if (ts.isBinaryExpression(parent) && isAssignment(parent.operatorToken.kind)) {
      if (parent.left === current) return true;
    }
    if (ts.isPrefixUnaryExpression(parent) || ts.isPostfixUnaryExpression(parent)) {
      return parent.operator === Kind.PlusPlusToken || parent.operator === Kind.MinusMinusToken;
    }
    if (ts.isForOfStatement(parent) || ts.isForInStatement(parent)) {
      return parent.initializer === current;
    }
    const isOutside =
      ts.isStatement(parent) ||
      ts.isSourceFile(parent) ||
      ts.isFunctionLike(parent) ||
      ts.isClassLike(parent) ||
      ts.isCallExpression(parent) ||
      ts.isNewExpression(parent) ||
      ts.isPropertyAccessExpression(parent) ||
      ts.isElementAccessExpression(parent);
    if (isOutside) return false;
    current = parent;
  }
};

const isReadingCall = (method: ts.Node) =>
  ts.isPropertyAccessExpression(method) &&
  ts.isCallExpression(method.parent) &&
  method.parent.expression === method &&
  READING_METHODS.has(method.name.text) &&
  (method.name.text === "includes" ||
    method.parent.arguments.every(
      (argument) =>
        ts.isStringLiteral(argument) ||
        ts.isNumericLiteral(argument) ||
        (ts.isArrowFunction(argument) &&
          argument.parameters.length <= 2 &&
          argument.parameters.every((parameter) => parameter.dotDotDotToken === undefined)),
    ));

const isValueRead = (node: ts.Node): boolean => {
  let current = node;
  for (;;) {
    const parent = current.parent;
    if (
      ts.isParenthesizedExpression(parent) ||
      ts.isNonNullExpression(parent) ||
      ts.isAsExpression(parent) ||
      ts.isSatisfiesExpression(parent)
    ) {
      current = parent;
      continue;
    }
    return ts.isCallExpression(parent)
      ? parent.expression !== current
      : READING_PARENTS.has(parent.kind) && !isInTarget(current);
  }
};

const isReadOnlyUse = (node: ts.Identifier) => {
  const parent = node.parent;
  if (ts.isForOfStatement(parent)) return parent.expression === node;
  return (
    ts.isTypeQueryNode(parent) ||
    ((ts.isPropertyAccessExpression(parent) || ts.isElementAccessExpression(parent)) &&
      parent.expression === node &&
      (isReadingCall(parent) || isValueRead(parent)))
  );
};

const everyUse = (
  checker: ts.TypeChecker,
  symbol: ts.Symbol,
  file: ts.SourceFile,
  test: (node: ts.Identifier) => boolean,
) => {
  const visit = (node: ts.Node): boolean =>
    (!ts.isIdentifier(node) ||
      (node.text !== "eval" && (getSymbol(checker, node) !== symbol || test(node)))) &&
    ts.forEachChild(node, (child) => (visit(child) ? undefined : true)) !== true;
  return visit(file);
};

export const isReassigned = (checker: ts.TypeChecker, symbol: ts.Symbol, file: ts.SourceFile) =>
  !everyUse(checker, symbol, file, (node) => !isInTarget(node));

export const isOnlyRead = (
  checker: ts.TypeChecker,
  symbol: ts.Symbol,
  declaration: ts.VariableDeclaration,
) =>
  everyUse(
    checker,
    symbol,
    declaration.getSourceFile(),
    (node) => node === declaration.name || isReadOnlyUse(node),
  );

export const isExported = (checker: ts.TypeChecker, symbol: ts.Symbol, file: ts.SourceFile) =>
  checker
    .getExportsOfModule(getPresent(checker.getSymbolAtLocation(file)))
    .some(
      (exported) =>
        exported === symbol ||
        ((exported.flags & ts.SymbolFlags.Alias) !== 0 &&
          checker.getAliasedSymbol(exported) === symbol),
    );
