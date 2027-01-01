import { defineRule } from "vite-plus/lint/plugins";
import type { ESTree } from "vite-plus/lint/plugins";
import { getEnclosingFunction, type FunctionNode } from "./syntax";

const getFunctionName = (node: FunctionNode) => {
  if (node.id) return node.id.name;
  return node.parent.type === "VariableDeclarator" && node.parent.id.type === "Identifier"
    ? node.parent.id.name
    : null;
};

const isInTry = (statement: ESTree.Node, enclosing: FunctionNode) => {
  for (let node = statement.parent; node && node !== enclosing; node = node.parent)
    if (node.type === "TryStatement") return true;
  return false;
};

const isTailPosition = (call: ESTree.Node, enclosing: FunctionNode) => {
  let child = call;
  for (let parent = call.parent; parent; parent = parent.parent) {
    if (parent === enclosing) return enclosing.body === child;
    if (parent.type === "ReturnStatement")
      return getEnclosingFunction(parent) === enclosing && !isInTry(parent, enclosing);
    const isResult =
      parent.type === "ConditionalExpression"
        ? parent.test !== child
        : parent.type === "LogicalExpression" && parent.right === child;
    if (!isResult) return false;
    child = parent;
  }
  return false;
};

export const noChainRecursion = defineRule({
  meta: {
    messages: {
      chain:
        "Walk this chain in a loop. `{{name}}` only calls itself last, once per link, so a long chain in a spec overflows the stack.",
    },
  },
  create: (context) => {
    const calls = new Map<FunctionNode, ESTree.CallExpression[]>();
    const passedWalkers = new Set<FunctionNode>();
    const findWalker = (node: ESTree.Node, name: string) => {
      let enclosing = getEnclosingFunction(node);
      while (enclosing !== null && getFunctionName(enclosing) !== name)
        enclosing = getEnclosingFunction(enclosing);
      return enclosing;
    };
    return {
      Identifier: (node) => {
        const parent = node.parent;
        if (parent.type !== "CallExpression" || parent.callee === node) return;
        const walker = findWalker(node, node.name);
        if (walker !== null) passedWalkers.add(walker);
      },
      CallExpression: (node) => {
        if (node.callee.type !== "Identifier") return;
        const enclosing = findWalker(node, node.callee.name);
        if (enclosing === null) return;
        const found = calls.get(enclosing);
        if (found === undefined) calls.set(enclosing, [node]);
        else found.push(node);
      },
      "Program:exit": () => {
        for (const [walker, selfCalls] of calls) {
          if (
            walker.async ||
            passedWalkers.has(walker) ||
            !selfCalls.every((call) => isTailPosition(call, walker))
          )
            continue;
          context.report({
            node: selfCalls[0],
            messageId: "chain",
            data: { name: getFunctionName(walker) ?? "" },
          });
        }
      },
    };
  },
});
