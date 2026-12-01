import type { ESTree, Variable } from "vite-plus/lint/plugins";

export type FunctionNode = ESTree.ArrowFunctionExpression | ESTree.Function;

export const isFunctionNode = (node: ESTree.Node): node is FunctionNode =>
  node.type === "ArrowFunctionExpression" ||
  node.type === "FunctionExpression" ||
  node.type === "FunctionDeclaration";

export const getCalleeName = (call: ESTree.CallExpression): string | null => {
  if (call.callee.type === "Identifier") return call.callee.name;
  if (call.callee.type !== "MemberExpression" || call.callee.computed) return null;
  if (call.callee.object.type !== "Identifier") return null;
  return call.callee.property.type === "Identifier"
    ? `${call.callee.object.name}.${call.callee.property.name}`
    : null;
};

export const isReassigned = (variable: Variable): boolean =>
  variable.references.some((reference) => reference.isWrite() && !reference.init);

export const isInsideFunction = (node: ESTree.Node): boolean => {
  let ancestor: ESTree.Node | null = node.parent;
  while (ancestor) {
    if (isFunctionNode(ancestor)) return true;
    ancestor = ancestor.parent;
  }
  return false;
};
