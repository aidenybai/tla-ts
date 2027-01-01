import { defineRule } from "vite-plus/lint/plugins";
import type { ESTree } from "vite-plus/lint/plugins";
import { getMethodName, isFunctionNode } from "./syntax";

const isWritten = (node: ESTree.Node | null | undefined) =>
  node?.type === "Literal" ||
  (node?.type === "TemplateLiteral" && node.expressions.length === 0) ||
  (node?.type === "TaggedTemplateExpression" && node.quasi.expressions.length === 0);

export const noReplacementStrings = defineRule({
  meta: {
    messages: {
      replacement:
        "Pass a function, such as `() => text`. `{{method}}` expands `$&`, `$1` and `$$` in a string, also where the text holds them by chance.",
    },
  },
  create: (context) => ({
    CallExpression: (node) => {
      const method = getMethodName(node);
      if (method !== "replace" && method !== "replaceAll") return;
      const replacement = node.arguments[1];
      if (replacement === undefined || isWritten(replacement) || isFunctionNode(replacement))
        return;
      if (replacement.type === "Identifier") {
        const definition = context.sourceCode
          .getScope(node)
          .references.find((reference) => reference.identifier === replacement)?.resolved
          ?.defs[0]?.node;
        if (definition !== undefined && isFunctionNode(definition)) return;
        if (
          definition?.type === "VariableDeclarator" &&
          definition.init &&
          (isWritten(definition.init) || isFunctionNode(definition.init))
        )
          return;
      }
      context.report({ node: replacement, messageId: "replacement", data: { method } });
    },
  }),
});
