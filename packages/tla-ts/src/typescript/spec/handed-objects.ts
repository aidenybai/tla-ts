import ts from "@typescript/typescript6";
import { skipCasts } from "../context";
import { COMPARISONS } from "./replaced-builtins";

type SymbolReader = (node: ts.Node) => ts.Symbol | undefined;

const isSameReference = (
  left: ts.Expression,
  right: ts.Expression,
  getSymbol: SymbolReader,
): boolean => {
  let currentLeft = left;
  let currentRight = right;
  for (;;) {
    const first = skipCasts(currentLeft);
    const second = skipCasts(currentRight);
    if (ts.isIdentifier(first) && ts.isIdentifier(second)) {
      const symbol = getSymbol(first);
      return symbol !== undefined && symbol === getSymbol(second);
    }
    if (
      !(
        ts.isPropertyAccessExpression(first) &&
        ts.isPropertyAccessExpression(second) &&
        first.name.text === second.name.text
      )
    )
      return false;
    currentLeft = first.expression;
    currentRight = second.expression;
  }
};

const findReturned = (body: ts.ConciseBody): ts.Expression[] => {
  if (!ts.isBlock(body)) return [body];
  const found: ts.Expression[] = [];
  const visit = (node: ts.Node): void => {
    if (ts.isReturnStatement(node) && node.expression !== undefined) found.push(node.expression);
    if (!ts.isFunctionLike(node)) ts.forEachChild(node, visit);
  };
  visit(body);
  return found;
};

const getOnlyReturned = (body: ts.ConciseBody) => {
  if (!ts.isBlock(body)) return body;
  const statement = body.statements.at(0);
  return body.statements.length === 1 && statement !== undefined && ts.isReturnStatement(statement)
    ? statement.expression
    : undefined;
};

const getReferenceText = (node: ts.Expression): string | undefined => {
  const reference = skipCasts(node);
  if (ts.isIdentifier(reference)) return reference.text;
  if (!ts.isPropertyAccessExpression(reference)) return undefined;
  const holder = getReferenceText(reference.expression);
  return holder === undefined || !ts.isIdentifier(reference.name)
    ? undefined
    : `${holder}.${reference.name.text}`;
};

export const findReturnedReference = (body: ts.ConciseBody) => {
  const node = getOnlyReturned(body);
  const text = node === undefined ? undefined : getReferenceText(node);
  return node === undefined || text === undefined ? undefined : { node, text };
};

export const findHandedObject = (
  object: ts.Expression,
  bodies: readonly ts.ConciseBody[],
  exportedVariables: ReadonlySet<ts.Symbol>,
  getSymbol: SymbolReader,
): "always" | "perhaps" | "never" => {
  const reference = skipCasts(object);
  const symbol = ts.isIdentifier(reference) ? getSymbol(reference) : undefined;
  if (symbol !== undefined && exportedVariables.has(symbol)) return "always";
  const isObject = (node: ts.Node) =>
    ts.isExpression(node) && isSameReference(node, reference, getSymbol);
  const isOnlyReturned = bodies.some((body) => {
    const returned = getOnlyReturned(body);
    return returned !== undefined && isObject(returned);
  });
  if (isOnlyReturned) return "always";
  const holder = ts.isPropertyAccessExpression(reference)
    ? findHandedObject(reference.expression, bodies, exportedVariables, getSymbol)
    : "never";
  if (holder !== "never") return holder;
  const isPassedOn = (node: ts.Node): boolean => {
    if (isObject(node)) return true;
    if (ts.isShorthandPropertyAssignment(node)) return isObject(node.name);
    if (ts.isPropertyAccessExpression(node) || ts.isFunctionLike(node)) return false;
    if (ts.isConditionalExpression(node)) {
      return isPassedOn(node.whenTrue) || isPassedOn(node.whenFalse);
    }
    if (ts.isBinaryExpression(node) && COMPARISONS.has(node.operatorToken.kind)) return false;
    return ts.forEachChild(node, (child) => isPassedOn(child) || undefined) ?? false;
  };
  return bodies.some((body) => findReturned(body).some(isPassedOn)) ? "perhaps" : "never";
};
