import { defineRule } from "vite-plus/lint/plugins";
import type { ESTree } from "vite-plus/lint/plugins";

const isNumber = (node: ESTree.Node | undefined) =>
  (node?.type === "Literal" && typeof node.value === "number") ||
  (node?.type === "UnaryExpression" &&
    node.operator === "-" &&
    node.argument.type === "Literal" &&
    typeof node.argument.value === "number");

export const preferTypedArrays = defineRule({
  meta: {
    messages: {
      typed: "Hold numbers in an Int32Array or Float64Array, not an array of boxed values.",
    },
  },
  create: (context) => ({
    CallExpression: (node) => {
      const callee = node.callee;
      if (callee.type !== "MemberExpression" || callee.computed) return;
      if (callee.property.type !== "Identifier") return;
      const isFilledArray =
        callee.property.name === "fill" &&
        callee.object.type === "NewExpression" &&
        callee.object.callee.type === "Identifier" &&
        callee.object.callee.name === "Array" &&
        isNumber(node.arguments[0]);
      const mapper = node.arguments[1];
      const isMappedLength =
        callee.property.name === "from" &&
        callee.object.type === "Identifier" &&
        callee.object.name === "Array" &&
        node.arguments[0]?.type === "ObjectExpression" &&
        mapper?.type === "ArrowFunctionExpression" &&
        mapper.params.length === 0 &&
        isNumber(mapper.body);
      if (isFilledArray || isMappedLength) context.report({ node, messageId: "typed" });
    },
  }),
});
