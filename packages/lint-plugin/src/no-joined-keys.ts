import { defineRule } from "vite-plus/lint/plugins";
import type { ESTree } from "vite-plus/lint/plugins";
import { getMethodName } from "./syntax";

const KEYED_METHODS = new Set(["get", "set", "has", "add", "delete"]);
const SEPARATOR = /^[\s,:;|#/.\0-]{0,2}$/;

const KEY_NAME = /(?:^k|K)ey$|(?:^i|I)d$/;

const isJoined = (node: ESTree.Node | null | undefined): node is ESTree.Expression => {
  if (node?.type === "TemplateLiteral")
    return (
      node.expressions.length > 1 &&
      node.quasis.every((quasi) => SEPARATOR.test(quasi.value.cooked ?? ""))
    );
  if (node?.type !== "CallExpression" || getMethodName(node) !== "join") return false;
  const separator = node.arguments[0];
  return (
    separator === undefined ||
    (separator.type === "Literal" &&
      typeof separator.value === "string" &&
      SEPARATOR.test(separator.value))
  );
};

export const noJoinedKeys = defineRule({
  meta: {
    messages: {
      joined:
        "Pack the parts into one number, or index flat arrays by them, instead of joining them into a string key. Parts that hold the separator join to the same key.",
    },
  },
  create: (context) => ({
    CallExpression: (node) => {
      const method = getMethodName(node);
      if (method === null || !KEYED_METHODS.has(method)) return;
      if (isJoined(node.arguments[0]))
        context.report({ node: node.arguments[0], messageId: "joined" });
    },
    VariableDeclarator: (node) => {
      if (node.id.type === "Identifier" && KEY_NAME.test(node.id.name) && isJoined(node.init))
        context.report({ node: node.init, messageId: "joined" });
    },
  }),
});
