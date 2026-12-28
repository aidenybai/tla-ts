import { defineRule } from "vite-plus/lint/plugins";
import type { ESTree } from "vite-plus/lint/plugins";
import type { FunctionNode } from "./syntax";

const isShortCircuited = (call: ESTree.CallExpression) => {
  let link: ESTree.Node = call;
  while (link.type === "CallExpression" || link.type === "MemberExpression") {
    if (link.optional) return true;
    link = link.type === "CallExpression" ? link.callee : link.object;
  }
  return false;
};

export const noOptionalClosures = defineRule({
  meta: {
    messages: {
      closure:
        "Use a loop instead of a closure that captures `{{name}}`. V8 allocates the locals a closure captures on every call of the function around it, even when `?.` skips the closure.",
    },
  },
  create: (context) => {
    const check = (node: FunctionNode) => {
      if (node.parent.type !== "CallExpression" || node.parent.callee === node) return;
      if (!isShortCircuited(node.parent)) return;
      const scope = context.sourceCode.getScope(node);
      const enclosing = scope.upper?.variableScope;
      if (enclosing === undefined || enclosing.type !== "function") return;
      const captured = scope.through.find(
        (reference) => reference.resolved?.scope.variableScope === enclosing,
      );
      if (captured === undefined) return;
      context.report({ node, messageId: "closure", data: { name: captured.identifier.name } });
    };
    return { ArrowFunctionExpression: check, FunctionExpression: check };
  },
});
