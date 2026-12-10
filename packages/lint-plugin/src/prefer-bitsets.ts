import { defineRule } from "vite-plus/lint/plugins";

export const preferBitsets = defineRule({
  meta: {
    messages: {
      bitset: "Mark small integers in a bitset or a Uint8Array indexed by them, not a Set<number>.",
    },
  },
  create: (context) => ({
    NewExpression: (node) => {
      if (node.callee.type !== "Identifier" || node.callee.name !== "Set") return;
      const parameter = node.typeArguments?.params[0];
      if (parameter?.type === "TSNumberKeyword") context.report({ node, messageId: "bitset" });
    },
  }),
});
