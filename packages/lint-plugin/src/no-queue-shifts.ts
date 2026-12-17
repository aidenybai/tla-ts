import { defineRule } from "vite-plus/lint/plugins";
import { getMethodName } from "./syntax";

export const noQueueShifts = defineRule({
  meta: {
    messages: {
      shift: "Read the queue through a head index. `shift()` moves every element left.",
    },
  },
  create: (context) => ({
    CallExpression: (node) => {
      if (getMethodName(node) === "shift" && node.arguments.length === 0) {
        context.report({ node, messageId: "shift" });
      }
    },
  }),
});
