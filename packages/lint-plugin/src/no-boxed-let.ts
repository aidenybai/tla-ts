import { defineRule } from "vite-plus/lint/plugins";

export const noBoxedLet = defineRule({
  meta: { messages: { box: "Write `let {{name}} = …` instead of boxing the value." } },
  create: (context) => ({
    VariableDeclarator: (node) => {
      if (node.id.type !== "Identifier" || node.init?.type !== "ObjectExpression") return;
      const property = node.init.properties[0];
      if (node.init.properties.length !== 1 || property.type !== "Property") return;
      if (property.key.type !== "Identifier" || property.method) return;
      const fieldName = property.key.name;
      if (fieldName !== "value" && fieldName !== "current") return;
      const references = context.sourceCode.getDeclaredVariables(node)[0].references;
      const hasOnlyFieldReads = references.every(
        (reference) =>
          reference.init ||
          (reference.identifier.parent.type === "MemberExpression" &&
            reference.identifier.parent.object === reference.identifier),
      );
      const hasFieldWrite = references.some((reference) => {
        const member = reference.identifier.parent;
        if (member.type !== "MemberExpression") return false;
        return (
          (member.parent.type === "AssignmentExpression" && member.parent.left === member) ||
          member.parent.type === "UpdateExpression"
        );
      });
      if (!hasOnlyFieldReads || !hasFieldWrite) return;
      context.report({ node, messageId: "box", data: { name: node.id.name } });
    },
  }),
});
