import { defineRule } from "vite-plus/lint/plugins";

export const noThrowHelpers = defineRule({
  meta: { messages: { helper: "Throw the named error where it happens instead of in a helper." } },
  create: (context) => ({
    ThrowStatement: (node) => {
      if (node.parent.type !== "BlockStatement" || node.parent.body.length !== 1) return;
      const owner = node.parent.parent;
      if (owner.type !== "ArrowFunctionExpression" && owner.type !== "FunctionDeclaration") return;
      if (owner.type === "ArrowFunctionExpression" && owner.parent.type !== "VariableDeclarator") {
        return;
      }
      context.report({ node: owner, messageId: "helper" });
    },
  }),
});
