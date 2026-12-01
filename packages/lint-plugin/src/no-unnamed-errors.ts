import { defineRule } from "vite-plus/lint/plugins";

const BUILT_IN_ERRORS = new Set(["Error", "TypeError", "RangeError", "SyntaxError"]);

export const noUnnamedErrors = defineRule({
  meta: { messages: { unnamed: "Throw a named error from `src/errors.ts`." } },
  create: (context) => ({
    ThrowStatement: (node) => {
      if (node.argument.type !== "NewExpression" && node.argument.type !== "CallExpression") return;
      if (node.argument.callee.type !== "Identifier") return;
      if (!BUILT_IN_ERRORS.has(node.argument.callee.name)) return;
      context.report({ node, messageId: "unnamed" });
    },
  }),
});
