import { defineRule } from "vite-plus/lint/plugins";
import type { ESTree } from "vite-plus/lint/plugins";
import { isInsideFunction } from "./syntax";

export const noNestedTypes = defineRule({
  meta: { messages: { nested: "Move this type to module scope." } },
  create: (context) => {
    const check = (node: ESTree.Node) => {
      if (isInsideFunction(node)) context.report({ node, messageId: "nested" });
    };
    return { TSInterfaceDeclaration: check, TSTypeAliasDeclaration: check };
  },
});
