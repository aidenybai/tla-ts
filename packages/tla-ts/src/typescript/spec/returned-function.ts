import ts from "@typescript/typescript6";
import { type FunctionNode, getAnyFunction, getReturned, skipCasts } from "../context";

const isInside = (node: ts.Node, outer: ts.Node) =>
  ts.findAncestor(node, (ancestor) => ancestor === outer) !== undefined;

export const returnsStatefulFunction = (
  factory: ts.Node,
  body: ts.ConciseBody,
  getSymbol: (node: ts.Node) => ts.Symbol | undefined,
  getChanged: (node: ts.Node) => readonly ts.Expression[],
): boolean => {
  const visited = new Set<FunctionNode>();
  const findLocalFunction = (expression: ts.Expression) => {
    const found =
      getAnyFunction(expression) ??
      (ts.isIdentifier(expression)
        ? getAnyFunction(getSymbol(expression)?.valueDeclaration)
        : undefined);
    return found !== undefined && isInside(found, factory) ? found : undefined;
  };
  const isChanging = (node: ts.Node, owner: FunctionNode): boolean => {
    const isCaptured = (changed: ts.Expression) => {
      const root = skipCasts(changed);
      const declaration = ts.isIdentifier(root) ? getSymbol(root)?.valueDeclaration : undefined;
      return (
        declaration !== undefined && isInside(declaration, factory) && !isInside(declaration, owner)
      );
    };
    if (getChanged(node).some(isCaptured)) return true;
    const callee = ts.isCallExpression(node) ? findLocalFunction(node.expression) : undefined;
    if (callee !== undefined && !isInside(callee, owner) && !visited.has(callee)) {
      visited.add(callee);
      if (isChanging(callee, callee)) return true;
    }
    return ts.forEachChild(node, (child) => isChanging(child, owner) || undefined) ?? false;
  };
  return getReturned(body).some((expression) => {
    const returned = findLocalFunction(skipCasts(expression));
    return returned !== undefined && isChanging(returned, returned);
  });
};
