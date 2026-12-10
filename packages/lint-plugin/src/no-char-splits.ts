import { defineRule } from "vite-plus/lint/plugins";
import { getMethodName } from "./syntax";

export const noCharSplits = defineRule({
  meta: {
    messages: {
      split: 'Read the string with `charCodeAt`. `split("")` allocates a string per character.',
    },
  },
  create: (context) => ({
    CallExpression: (node) => {
      if (getMethodName(node) !== "split") return;
      const separator = node.arguments[0];
      if (node.arguments.length === 1 && separator.type === "Literal" && separator.value === "") {
        context.report({ node, messageId: "split" });
      }
    },
  }),
});
