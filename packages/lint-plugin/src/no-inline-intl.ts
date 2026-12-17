import { defineRule } from "vite-plus/lint/plugins";
import type { ESTree } from "vite-plus/lint/plugins";
import { isInsideFunction } from "./syntax";

const isConstant = (node: ESTree.Node): boolean =>
  node.type === "Literal" ||
  (node.type === "ArrayExpression" &&
    node.elements.every((element) => element !== null && isConstant(element))) ||
  (node.type === "ObjectExpression" &&
    node.properties.every(
      (property) =>
        property.type === "Property" && !property.computed && isConstant(property.value),
    ));

export const noInlineIntl = defineRule({
  meta: {
    messages: {
      intl: "Build this formatter once at module scope. Its options never change, and each construction looks up the locale again.",
    },
  },
  create: (context) => ({
    NewExpression: (node) => {
      const callee = node.callee;
      if (callee.type !== "MemberExpression" || callee.computed) return;
      if (callee.object.type !== "Identifier" || callee.object.name !== "Intl") return;
      if (!node.arguments.every((argument) => isConstant(argument))) return;
      if (isInsideFunction(node)) context.report({ node, messageId: "intl" });
    },
  }),
});
