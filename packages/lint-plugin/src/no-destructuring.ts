import { defineRule } from "vite-plus/lint/plugins";
import type { ESTree } from "vite-plus/lint/plugins";
import { isFunctionNode } from "./syntax";

export const noDestructuring = defineRule({
  meta: {
    messages: {
      parameter: "Name this parameter and read its fields with dot notation.",
      variable: "Read these fields with dot notation, so they keep their context.",
    },
  },
  create: (context) => {
    const check = (node: ESTree.ObjectPattern | ESTree.ArrayPattern) => {
      const target = node.parent.type === "AssignmentPattern" ? node.parent : node;
      const owner = target.parent;
      if (isFunctionNode(owner)) {
        context.report({ node, messageId: "parameter" });
        return;
      }
      if (owner.type !== "VariableDeclarator" || owner.id !== target) return;
      const hasRest =
        node.type === "ArrayPattern"
          ? node.elements.some((element) => element?.type === "RestElement")
          : node.properties.some((property) => property.type === "RestElement");
      if (hasRest) return;
      const isLazyImport =
        owner.init?.type === "AwaitExpression" && owner.init.argument.type === "ImportExpression";
      const isCallTuple = node.type === "ArrayPattern" && owner.init?.type !== "Identifier";
      if (isLazyImport || isCallTuple) return;
      context.report({ node, messageId: "variable" });
    };
    return { ArrayPattern: check, ObjectPattern: check };
  },
});
