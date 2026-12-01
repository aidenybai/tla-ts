import { defineRule } from "vite-plus/lint/plugins";
import type { ESTree } from "vite-plus/lint/plugins";

const isSortCall = (node: ESTree.Node): boolean =>
  node.type === "CallExpression" &&
  node.callee.type === "MemberExpression" &&
  !node.callee.computed &&
  node.callee.property.type === "Identifier" &&
  (node.callee.property.name === "sort" || node.callee.property.name === "toSorted");

const isEnd = (node: ESTree.Node): boolean =>
  (node.type === "Literal" && node.value === 0) ||
  (node.type === "UnaryExpression" &&
    node.operator === "-" &&
    node.argument.type === "Literal" &&
    node.argument.value === 1) ||
  (node.type === "BinaryExpression" &&
    node.operator === "-" &&
    node.left.type === "MemberExpression" &&
    !node.left.computed &&
    node.left.property.type === "Identifier" &&
    node.left.property.name === "length" &&
    node.right.type === "Literal" &&
    node.right.value === 1);

export const noSortForExtremes = defineRule({
  meta: {
    messages: {
      extreme:
        "Find the smallest or largest element in one pass. Sorting the whole array to read one end costs n log n.",
    },
  },
  create: (context) => ({
    MemberExpression: (node) => {
      if (node.computed && isSortCall(node.object) && isEnd(node.property)) {
        context.report({ node, messageId: "extreme" });
      }
    },
    CallExpression: (node) => {
      const callee = node.callee;
      if (callee.type !== "MemberExpression" || callee.computed) return;
      if (callee.property.type !== "Identifier" || callee.property.name !== "at") return;
      const argument = node.arguments[0];
      if (isSortCall(callee.object) && argument !== undefined && isEnd(argument)) {
        context.report({ node, messageId: "extreme" });
      }
    },
  }),
});
