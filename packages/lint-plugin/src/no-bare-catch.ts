import { defineRule } from "vite-plus/lint/plugins";

export const noBareCatch = defineRule({
  meta: {
    messages: {
      bare: "Name the error and rethrow the ones you don't expect. A bare catch also hides a stack overflow and a bug in the code it guards.",
    },
  },
  create: (context) => ({
    CatchClause: (node) => {
      if (node.param === null) context.report({ node, messageId: "bare" });
    },
  }),
});
