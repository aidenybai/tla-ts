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

export const getMethodName = (call: ESTree.CallExpression): string | null =>
  call.callee.type === "MemberExpression" &&
  !call.callee.computed &&
  call.callee.property.type === "Identifier"
    ? call.callee.property.name
    : null;

export const isReassigned = (variable: Variable): boolean =>
  variable.references.some((reference) => reference.isWrite() && !reference.init);

export const isSpreadOf = (member: ESTree.Node | null, name: string): boolean =>
  member?.type === "SpreadElement" &&
  member.argument.type === "Identifier" &&
  member.argument.name === name;

export const getEnclosingFunction = (node: ESTree.Node): FunctionNode | null => {
  let ancestor: ESTree.Node | null = node.parent;
  while (ancestor && !isFunctionNode(ancestor)) ancestor = ancestor.parent;
  return ancestor;
};

export const isInsideFunction = (node: ESTree.Node): boolean => getEnclosingFunction(node) !== null;

const LOOPS = new Set([
  "ForStatement",
  "ForInStatement",
  "ForOfStatement",
  "WhileStatement",
  "DoWhileStatement",
]);
const ITERATING_METHODS = new Set([
  "forEach",
  "map",
  "flatMap",
  "filter",
  "reduce",
  "some",
  "every",
  "find",
  "findIndex",
]);

export const getEnclosingLoop = (node: ESTree.Node): ESTree.Node | null => {
  let child: ESTree.Node = node;
  let ancestor: ESTree.Node | null = node.parent;
  while (ancestor) {
    if (LOOPS.has(ancestor.type) && "body" in ancestor && ancestor.body === child) return ancestor;
    if (isFunctionNode(ancestor)) {
      const call = ancestor.parent;
      const method =
        call?.type === "CallExpression" && call.arguments[0] === ancestor
          ? getMethodName(call)
          : null;
      return method !== null && ITERATING_METHODS.has(method) ? ancestor : null;
    }
    child = ancestor;
    ancestor = ancestor.parent;
  }
  return null;
};

export const isWithin = (node: ESTree.Node, container: ESTree.Node): boolean => {
  let ancestor: ESTree.Node | null = node;
  while (ancestor) {
    if (ancestor === container) return true;
    ancestor = ancestor.parent;
  }
  return false;
};
