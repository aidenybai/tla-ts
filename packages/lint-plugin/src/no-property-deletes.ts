import { defineRule } from "vite-plus/lint/plugins";

export const noPropertyDeletes = defineRule({
  meta: {
    messages: {
      delete:
        "Set the field to undefined instead. `delete` changes the object's shape and slows every later read.",
    },
  },
  create: (context) => ({
    UnaryExpression: (node) => {
      if (node.operator === "delete" && node.argument.type === "MemberExpression") {
        context.report({ node, messageId: "delete" });
      }
    },
  }),
});
