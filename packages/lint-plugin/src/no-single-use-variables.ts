import { defineRule } from "vite-plus/lint/plugins";

export const noSingleUseVariables = defineRule({
  meta: { messages: { inline: "Return this expression instead of naming it `{{name}}` first." } },
  create: (context) => ({
    ReturnStatement: (node) => {
      if (node.argument?.type !== "Identifier" || node.parent.type !== "BlockStatement") return;
      const statements = node.parent.body;
      const previous = statements[statements.indexOf(node) - 1];
      if (previous?.type !== "VariableDeclaration" || previous.kind !== "const") return;
      const declarator = previous.declarations[0];
      if (previous.declarations.length !== 1 || declarator.id.type !== "Identifier") return;
      if (declarator.id.name !== node.argument.name || declarator.id.typeAnnotation) return;
      if (declarator.init?.type === "ArrowFunctionExpression") return;
      const variable = context.sourceCode.getDeclaredVariables(declarator)[0];
      if (variable.references.filter((reference) => reference.isRead()).length !== 1) return;
      context.report({ node: declarator, messageId: "inline", data: { name: declarator.id.name } });
    },
  }),
});
