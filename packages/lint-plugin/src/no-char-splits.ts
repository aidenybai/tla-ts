import { defineRule } from "vite-plus/lint/plugins";

export const noCharSplits = defineRule({
  meta: {
    messages: {
      split: 'Read the string with `charCodeAt`. `split("")` allocates a string per character.',
    },
  },
  create: (context) => ({
    CallExpression: (node) => {
      const callee = node.callee;
      if (callee.type !== "MemberExpression" || callee.computed) return;
      if (callee.property.type !== "Identifier" || callee.property.name !== "split") return;
      const separator = node.arguments[0];
      if (node.arguments.length === 1 && separator.type === "Literal" && separator.value === "") {
        context.report({ node, messageId: "split" });
      }
    },
  }),
});
