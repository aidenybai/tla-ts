import { defineRule } from "vite-plus/lint/plugins";

export const noContextSpread = defineRule({
  meta: {
    messages: {
      spread:
        "Name the fields that this stored context needs. `...{{name}}` also keeps flags that only hold for the call it came from.",
    },
  },
  create: (context) => ({
    SpreadElement: (node) => {
      if (node.argument.type !== "Identifier" || !/context$/i.test(node.argument.name)) return;
      if (node.parent.type !== "ObjectExpression") return;
      const holder = node.parent.parent;
      if (holder.type !== "Property" || holder.value !== node.parent) return;
      if (holder.key.type !== "Identifier" || holder.key.name !== "context") return;
      context.report({ node, messageId: "spread", data: { name: node.argument.name } });
    },
  }),
});
