import { defineRule } from "vite-plus/lint/plugins";
import type { ESTree } from "vite-plus/lint/plugins";
import { getCalleeName } from "./syntax";

const NONDETERMINISTIC_CALLS = new Set([
  "Math.random",
  "Date.now",
  "performance.now",
  "crypto.randomUUID",
]);

export const noNondeterministicTests = defineRule({
  meta: {
    messages: {
      nondeterministic: "Use a fixed value, so the test gives the same result each run.",
    },
  },
  create: (context) => {
    const report = (node: ESTree.Node) => context.report({ node, messageId: "nondeterministic" });
    return {
      CallExpression: (node) => {
        const name = getCalleeName(node);
        if (name !== null && NONDETERMINISTIC_CALLS.has(name)) report(node);
      },
      NewExpression: (node) => {
        if (node.callee.type !== "Identifier" || node.callee.name !== "Date") return;
        if (node.arguments.length === 0) report(node);
      },
    };
  },
});
