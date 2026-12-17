import { defineRule } from "vite-plus/lint/plugins";
import type { ESTree } from "vite-plus/lint/plugins";
import { getCalleeName, isFunctionNode } from "./syntax";

const isGuarded = (node: ESTree.Node): boolean => {
  let child: ESTree.Node = node;
  let ancestor: ESTree.Node | null = node.parent;
  while (ancestor && !isFunctionNode(ancestor)) {
    if (
      (ancestor.type === "ConditionalExpression" || ancestor.type === "IfStatement") &&
      ancestor.test !== child
    ) {
      return true;
    }
    child = ancestor;
    ancestor = ancestor.parent;
  }
  return false;
};

export const noUnguardedTransforms = defineRule({
  meta: {
    messages: {
      transform:
        "Call ts.transform only where the node holds what the transformer changes. Each call builds a transformation context, which costs more than the visit.",
    },
  },
  create: (context) => ({
    CallExpression: (node) => {
      if (getCalleeName(node) === "ts.transform" && !isGuarded(node)) {
        context.report({ node, messageId: "transform" });
      }
    },
  }),
});
