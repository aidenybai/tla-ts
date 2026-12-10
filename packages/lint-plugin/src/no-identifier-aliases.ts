import { defineRule } from "vite-plus/lint/plugins";
import { isReassigned } from "./syntax";

const CONSTANT_NAME = /^[A-Z][A-Z0-9_]*$/;

export const noIdentifierAliases = defineRule({
  meta: { messages: { alias: "Use `{{original}}` instead of the alias `{{name}}`." } },
  create: (context) => ({
    VariableDeclarator: (node) => {
      if (node.id.type !== "Identifier" || node.id.typeAnnotation) return;
      if (node.init?.type !== "Identifier" || node.init.name === "undefined") return;
      if (CONSTANT_NAME.test(node.init.name)) return;
      if (node.parent.type !== "VariableDeclaration" || node.parent.kind !== "const") return;
      const originalName = node.init.name;
      const reference = context.sourceCode
        .getScope(node)
        .references.find((innerReference) => innerReference.identifier === node.init);
      if (!reference?.resolved || isReassigned(reference.resolved)) return;
      context.report({
        node,
        messageId: "alias",
        data: { name: node.id.name, original: originalName },
      });
    },
  }),
});
