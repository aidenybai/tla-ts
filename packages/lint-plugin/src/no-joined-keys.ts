import { defineRule } from "vite-plus/lint/plugins";
import { getMethodName } from "./syntax";

const KEYED_METHODS = new Set(["get", "set", "has", "add", "delete"]);
const SEPARATOR = /^[\s,:;|#/-]{0,2}$/;

export const noJoinedKeys = defineRule({
  meta: {
    messages: {
      joined:
        "Pack the parts into one number, or index flat arrays by them, instead of joining them into a string key.",
    },
  },
  create: (context) => ({
    CallExpression: (node) => {
      const method = getMethodName(node);
      if (method === null || !KEYED_METHODS.has(method)) return;
      const key = node.arguments[0];
      if (key?.type !== "TemplateLiteral" || key.expressions.length < 2) return;
      if (!key.quasis.every((quasi) => SEPARATOR.test(quasi.value.cooked ?? ""))) return;
      context.report({ node: key, messageId: "joined" });
    },
  }),
});
