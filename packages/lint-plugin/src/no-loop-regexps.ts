import { defineRule } from "vite-plus/lint/plugins";
import type { ESTree } from "vite-plus/lint/plugins";
import { getEnclosingLoop } from "./syntax";

export const noLoopRegexps = defineRule({
  meta: {
    messages: {
      regexp: "Build this RegExp once outside the loop. Each pass compiles it again.",
    },
  },
  create: (context) => {
    const check = (node: ESTree.CallExpression | ESTree.NewExpression) => {
      if (node.callee.type !== "Identifier" || node.callee.name !== "RegExp") return;
      if (getEnclosingLoop(node)) context.report({ node, messageId: "regexp" });
    };
    return { CallExpression: check, NewExpression: check };
  },
});
