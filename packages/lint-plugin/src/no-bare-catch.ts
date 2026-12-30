import { defineRule } from "vite-plus/lint/plugins";

const REASON = /^\s*HACK: \S/;

export const noBareCatch = defineRule({
  meta: {
    messages: {
      bare: "Name the error and rethrow the ones you don't expect. A bare catch also hides a stack overflow and a bug in the code it guards. If every error must count, say why in a `HACK: reason` comment.",
    },
  },
  create: (context) => ({
    CatchClause: (node) => {
      if (node.param !== null) return;
      const [comment] = context.sourceCode.getCommentsInside(node.body);
      if (comment === undefined || !REASON.test(comment.value))
        context.report({ node, messageId: "bare" });
    },
  }),
});
