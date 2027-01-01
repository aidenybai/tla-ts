import { defineRule } from "vite-plus/lint/plugins";
import type { ESTree } from "vite-plus/lint/plugins";
import { getMethodName } from "./syntax";

const MAKERS = new Set(["mkdtemp", "mkdtempSync"]);
const REMOVERS = new Set(["rm", "rmSync"]);

export const noLeftoverDirectories = defineRule({
  meta: {
    messages: {
      leftover:
        "Remove this temporary directory when the test ends, with `onTestFinished` or `afterAll`.",
    },
  },
  create: (context) => {
    const made: ESTree.CallExpression[] = [];
    let isRemoving = false;
    return {
      CallExpression: (node) => {
        const name =
          node.callee.type === "Identifier" ? node.callee.name : (getMethodName(node) ?? "");
        if (REMOVERS.has(name)) isRemoving = true;
        if (MAKERS.has(name)) made.push(node);
      },
      "Program:exit": () => {
        if (isRemoving) return;
        for (const node of made) context.report({ node, messageId: "leftover" });
      },
    };
  },
});
