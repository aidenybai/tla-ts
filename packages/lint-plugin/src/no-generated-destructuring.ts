import { defineRule } from "vite-plus/lint/plugins";
import type { ESTree } from "vite-plus/lint/plugins";

const ARRAY_PATTERN = /\b(?:const|let|var)\s*\[/;

export const noGeneratedDestructuring = defineRule({
  meta: {
    messages: {
      destructuring:
        "Read the elements by index in code for `new Function`. Array destructuring runs the iterator protocol, which V8's interpreter runs slowly in code that runs few times.",
    },
  },
  create: (context) => {
    const patterns: ESTree.Node[] = [];
    let isGenerating = false;
    return {
      NewExpression: (node) => {
        if (node.callee.type === "Identifier" && node.callee.name === "Function")
          isGenerating = true;
      },
      TemplateLiteral: (node) => {
        const text = node.quasis.map((quasi) => quasi.value.raw).join("${}");
        if (ARRAY_PATTERN.test(text)) patterns.push(node);
      },
      Literal: (node) => {
        if (typeof node.value === "string" && ARRAY_PATTERN.test(node.value)) patterns.push(node);
      },
      "Program:exit": () => {
        if (!isGenerating) return;
        for (const node of patterns) context.report({ node, messageId: "destructuring" });
      },
    };
  },
});
