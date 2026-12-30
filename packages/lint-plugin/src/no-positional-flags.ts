import { defineRule } from "vite-plus/lint/plugins";

export const noPositionalFlags = defineRule({
  meta: {
    messages: {
      flag: "Take an options object with a named field instead of a bare `{{flag}}`, whose meaning the call doesn't show.",
    },
  },
  create: (context) => ({
    CallExpression: (node) => {
      if (node.callee.type !== "Identifier" || node.arguments.length < 2) return;
      for (const argument of node.arguments) {
        if (argument.type !== "Literal" || typeof argument.value !== "boolean") continue;
        context.report({
          node: argument,
          messageId: "flag",
          data: { flag: String(argument.value) },
        });
      }
    },
  }),
});
