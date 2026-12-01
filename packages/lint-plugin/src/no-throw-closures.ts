import { defineRule } from "vite-plus/lint/plugins";
import type { ESTree } from "vite-plus/lint/plugins";
import { isFunctionNode, type FunctionNode } from "./syntax";

const isInsideThrow = (node: FunctionNode) => {
  let ancestor: ESTree.Node | null = node.parent;
  while (ancestor && !isFunctionNode(ancestor)) {
    if (ancestor.type === "ThrowStatement") return true;
    ancestor = ancestor.parent;
  }
  return false;
};

export const noThrowClosures = defineRule({
  meta: {
    messages: {
      closure:
        "Pass `{{name}}` to a module-level function. A closure at a throw site makes V8 allocate the locals it captures on every call, even when nothing throws.",
    },
  },
  create: (context) => {
    const check = (node: FunctionNode) => {
      if (!isInsideThrow(node)) return;
      const scope = context.sourceCode.getScope(node);
      const thrower = scope.upper?.variableScope;
      if (thrower === undefined || thrower.type !== "function") return;
      const captured = scope.through.find(
        (reference) => reference.resolved?.scope.variableScope === thrower,
      );
      if (captured === undefined) return;
      context.report({ node, messageId: "closure", data: { name: captured.identifier.name } });
    };
    return { ArrowFunctionExpression: check, FunctionExpression: check };
  },
});
