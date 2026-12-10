import { defineRule } from "vite-plus/lint/plugins";

export const noForwardingModules = defineRule({
  meta: {
    messages: { forward: "Import from the modules this file forwards, and delete the file." },
  },
  create: (context) => ({
    Program: (node) => {
      const isForwarding = node.body.every(
        (statement) =>
          statement.type === "ImportDeclaration" ||
          statement.type === "ExportAllDeclaration" ||
          (statement.type === "ExportNamedDeclaration" && !statement.declaration),
      );
      const hasForward = node.body.some(
        (statement) =>
          statement.type === "ExportAllDeclaration" || statement.type === "ExportNamedDeclaration",
      );
      if (isForwarding && hasForward) context.report({ node, messageId: "forward" });
    },
  }),
});
