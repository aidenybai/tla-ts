import { defineRule } from "vite-plus/lint/plugins";

export const noQueueShifts = defineRule({
  meta: {
    messages: {
      shift: "Read the queue through a head index. `shift()` moves every element left.",
    },
  },
  create: (context) => ({
    CallExpression: (node) => {
      const callee = node.callee;
      if (callee.type !== "MemberExpression" || callee.computed) return;
      if (callee.property.type !== "Identifier" || callee.property.name !== "shift") return;
      if (node.arguments.length === 0) context.report({ node, messageId: "shift" });
    },
  }),
});
