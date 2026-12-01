import { defineRule } from "vite-plus/lint/plugins";
import type { ESTree } from "vite-plus/lint/plugins";
import { isFunctionNode } from "./syntax";
import type { FunctionNode } from "./syntax";

const PREFIX = /^_*(?:(?:is|has|should|did)(?=[A-Z0-9]|$)|(?:IS|HAS|SHOULD|DID)_)/;
const COMPARISON_OPERATORS = new Set([
  "===",
  "!==",
  "==",
  "!=",
  "<",
  "<=",
  ">",
  ">=",
  "in",
  "instanceof",
]);

const isBooleanExpression = (node: ESTree.Expression): boolean => {
  switch (node.type) {
    case "Literal":
      return typeof node.value === "boolean";
    case "UnaryExpression":
      return node.operator === "!" || node.operator === "delete";
    case "BinaryExpression":
      return COMPARISON_OPERATORS.has(node.operator);
    case "LogicalExpression":
      return isBooleanExpression(node.left) && isBooleanExpression(node.right);
    default:
      return false;
  }
};

const isBooleanBinding = (node: ESTree.BindingIdentifier) => {
  if (node.typeAnnotation) return node.typeAnnotation.typeAnnotation.type === "TSBooleanKeyword";
  if (node.parent.type === "VariableDeclarator") {
    return node.parent.init !== null && isBooleanExpression(node.parent.init);
  }
  return (
    node.parent.type === "AssignmentPattern" &&
    isFunctionNode(node.parent.parent) &&
    isBooleanExpression(node.parent.right)
  );
};

export const booleanPrefix = defineRule({
  meta: {
    messages: { prefix: "Start the boolean `{{name}}` with `is`, `has`, `should` or `did`." },
  },
  create: (context) => {
    const check = (node: ESTree.Node) => {
      const binding = node.type === "AssignmentPattern" ? node.left : node;
      if (binding.type !== "Identifier" || PREFIX.test(binding.name)) return;
      if (!isBooleanBinding(binding)) return;
      context.report({ node: binding, messageId: "prefix", data: { name: binding.name } });
    };
    const checkParameters = (node: FunctionNode) => {
      for (const param of node.params) check(param);
    };
    return {
      VariableDeclarator: (node) => check(node.id),
      ArrowFunctionExpression: checkParameters,
      FunctionDeclaration: checkParameters,
      FunctionExpression: checkParameters,
    };
  },
});
