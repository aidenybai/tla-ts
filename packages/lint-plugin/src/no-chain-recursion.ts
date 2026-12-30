import { defineRule } from "vite-plus/lint/plugins";
import type { ESTree } from "vite-plus/lint/plugins";
import { getEnclosingFunction, type FunctionNode } from "./syntax";

const getFunctionName = (node: FunctionNode) => {
  if (node.id) return node.id.name;
  return node.parent.type === "VariableDeclarator" && node.parent.id.type === "Identifier"
    ? node.parent.id.name
    : null;
};

const isTailPosition = (call: ESTree.Node, enclosing: FunctionNode) => {
  let child = call;
  for (let parent = call.parent; parent; parent = parent.parent) {
    if (parent === enclosing) return enclosing.body === child;
    if (parent.type === "ReturnStatement") return getEnclosingFunction(parent) === enclosing;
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
    return {
      CallExpression: (node) => {
        if (node.callee.type !== "Identifier") return;
        const name = node.callee.name;
        let enclosing = getEnclosingFunction(node);
        while (enclosing !== null && getFunctionName(enclosing) !== name)
          enclosing = getEnclosingFunction(enclosing);
        if (enclosing === null) return;
        const found = calls.get(enclosing);
        if (found === undefined) calls.set(enclosing, [node]);
        else found.push(node);
      },
      "Program:exit": () => {
        for (const [walker, selfCalls] of calls) {
          if (walker.async || !selfCalls.every((call) => isTailPosition(call, walker))) continue;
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
