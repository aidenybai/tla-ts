import { defineRule } from "vite-plus/lint/plugins";
import type { ESTree } from "vite-plus/lint/plugins";

const CACHE_NAME = /cache|memo(?:ized?|s|$)/i;
const COLLECTIONS = new Set(["Map", "WeakMap"]);

export const noCaches = defineRule({
  meta: { messages: { cache: "Make the work `{{name}}` saves fast instead of caching it." } },
  create: (context) => {
    const check = (name: ESTree.Node, value: ESTree.Expression | null) => {
      if (name.type !== "Identifier" && name.type !== "PrivateIdentifier") return;
      if (!CACHE_NAME.test(name.name) || value?.type !== "NewExpression") return;
      if (value.callee.type !== "Identifier" || !COLLECTIONS.has(value.callee.name)) return;
      context.report({ node: name, messageId: "cache", data: { name: name.name } });
    };
    return {
      VariableDeclarator: (node) => check(node.id, node.init),
      PropertyDefinition: (node) => check(node.key, node.value),
    };
  },
});
