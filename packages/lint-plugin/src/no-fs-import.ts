import { defineRule } from "vite-plus/lint/plugins";
import type { ESTree } from "vite-plus/lint/plugins";

const FS_MODULES = new Set(["fs", "node:fs", "fs/promises", "node:fs/promises"]);

export const noFsImport = defineRule({
  meta: {
    messages: {
      import:
        "Read node:fs through `fileSystem` from src/file-system.ts. An import builds its ESM namespace, which loads fs/promises, readline and the fs streams.",
    },
  },
  create: (context) => {
    const check = (node: ESTree.Node, source: ESTree.Node) => {
      if (source.type !== "Literal" || typeof source.value !== "string") return;
      if (FS_MODULES.has(source.value)) context.report({ node, messageId: "import" });
    };
    return {
      ImportDeclaration: (node) => {
        if (node.importKind !== "type") check(node, node.source);
      },
      ImportExpression: (node) => check(node, node.source),
    };
  },
});
