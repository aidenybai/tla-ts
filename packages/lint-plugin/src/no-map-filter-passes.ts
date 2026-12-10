import { defineRule } from "vite-plus/lint/plugins";
import type { ESTree } from "vite-plus/lint/plugins";

const isTruthyFilter = (node: ESTree.Node | undefined): boolean =>
  (node?.type === "Identifier" && node.name === "Boolean") ||
  (node?.type === "ArrowFunctionExpression" &&
    node.params.length === 1 &&
    node.params[0].type === "Identifier" &&
    node.body.type === "Identifier" &&
    node.body.name === node.params[0].name);

export const noMapFilterPasses = defineRule({
  meta: {
    messages: {
      passes:
        "Transform and drop empty results in one pass with `flatMap` or a loop, not `map` then `filter`.",
    },
  },
  create: (context) => ({
    CallExpression: (node) => {
      const callee = node.callee;
      if (callee.type !== "MemberExpression" || callee.computed) return;
      if (callee.property.type !== "Identifier" || callee.property.name !== "filter") return;
      if (!isTruthyFilter(node.arguments[0])) return;
      const inner = callee.object;
      const isMap =
        inner.type === "CallExpression" &&
        inner.callee.type === "MemberExpression" &&
        !inner.callee.computed &&
        inner.callee.property.type === "Identifier" &&
        inner.callee.property.name === "map" &&
        inner.callee.object.type !== "ArrayExpression";
      if (isMap) context.report({ node, messageId: "passes" });
    },
  }),
});
