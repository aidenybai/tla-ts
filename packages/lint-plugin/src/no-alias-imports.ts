import { defineRule } from "vite-plus/lint/plugins";

export const noAliasImports = defineRule({
  meta: { messages: { alias: "Import `{{imported}}` under its own name." } },
  create: (context) => ({
    ImportSpecifier: (node) => {
      const imported =
        node.imported.type === "Identifier" ? node.imported.name : node.imported.value;
      if (imported === node.local.name || imported === "default") return;
      context.report({ node, messageId: "alias", data: { imported } });
    },
  }),
});
