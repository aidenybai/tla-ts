import { defineRule } from "vite-plus/lint/plugins";
import type { ESTree } from "vite-plus/lint/plugins";

const STARTERS = new Set(["spawn", "exec", "execFile", "fork"]);

export const noDirectSpawns = defineRule({
  meta: {
    messages: {
      spawn:
        "Start this process through src/prover/run-process.ts, which also stops it. A child that nothing stops keeps running after Ctrl-C.",
    },
  },
  create: (context) => ({
    ImportDeclaration: (node) => {
      if (node.importKind === "type" || !/^(?:node:)?child_process$/.test(node.source.value))
        return;
      const starter = node.specifiers.find(
        (specifier) =>
          specifier.type !== "ImportSpecifier" ||
          (specifier.importKind !== "type" &&
            specifier.imported.type === "Identifier" &&
            STARTERS.has(specifier.imported.name)),
      );
      if (starter !== undefined) context.report({ node: starter, messageId: "spawn" });
    },
    CallExpression: (node) => {
      if (node.callee.type !== "MemberExpression") return;
      const method: ESTree.Node = node.callee.property;
      const receiver: ESTree.Node = node.callee.object;
      if (method.type !== "Identifier" || !STARTERS.has(method.name)) return;
      if (receiver.type !== "CallExpression" || receiver.arguments[0]?.type !== "Literal") return;
      if (receiver.arguments[0].value === "node:child_process")
        context.report({ node: method, messageId: "spawn" });
    },
  }),
});
