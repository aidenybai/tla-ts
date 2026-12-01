import { defineRule } from "vite-plus/lint/plugins";
import type { ESTree } from "vite-plus/lint/plugins";
import { getEnclosingLoop } from "./syntax";

// Whether the value copies all of `name` into a new array or object.
const isCopyOf = (value: ESTree.Expression, name: string): boolean => {
  if (value.type === "ArrayExpression") {
    return value.elements.some(
      (element) =>
        element?.type === "SpreadElement" &&
        element.argument.type === "Identifier" &&
        element.argument.name === name,
    );
  }
  if (value.type === "ObjectExpression") {
    return value.properties.some(
      (property) =>
        property.type === "SpreadElement" &&
        property.argument.type === "Identifier" &&
        property.argument.name === name,
    );
  }
  return (
    value.type === "CallExpression" &&
    value.callee.type === "MemberExpression" &&
    !value.callee.computed &&
    value.callee.object.type === "Identifier" &&
    value.callee.object.name === name &&
    value.callee.property.type === "Identifier" &&
    value.callee.property.name === "concat"
  );
};

export const noLoopSpreads = defineRule({
  meta: {
    messages: {
      spread: "Push into this collection instead. Copying it on every pass is quadratic.",
    },
  },
  create: (context) => ({
    AssignmentExpression: (node) => {
      if (node.operator !== "=" || node.left.type !== "Identifier") return;
      if (isCopyOf(node.right, node.left.name) && getEnclosingLoop(node)) {
        context.report({ node, messageId: "spread" });
      }
    },
  }),
});
