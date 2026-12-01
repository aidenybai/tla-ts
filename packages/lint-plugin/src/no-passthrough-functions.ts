import { defineRule } from "vite-plus/lint/plugins";
import type { ESTree } from "vite-plus/lint/plugins";

const getOnlyExpression = (node: ESTree.ArrowFunctionExpression) => {
  if (node.body.type !== "BlockStatement") return node.body;
  const statement = node.body.body[0];
  if (node.body.body.length !== 1 || statement.type !== "ReturnStatement") return null;
  return statement.argument;
};

export const noPassthroughFunctions = defineRule({
  meta: {
    messages: {
      passthrough: "`{{name}}` only passes its call through. Call `{{callee}}` directly.",
    },
  },
  create: (context) => ({
    VariableDeclarator: (node) => {
      if (node.id.type !== "Identifier" || node.id.typeAnnotation) return;
      if (node.init?.type !== "ArrowFunctionExpression") return;
      const call = getOnlyExpression(node.init);
      if (call?.type !== "CallExpression" || call.callee.type !== "Identifier") return;
      const params = node.init.params;
      if (params.length === 0 || params.length !== call.arguments.length) return;
      const isPassthrough = params.every((param, paramIndex) => {
        const argument = call.arguments[paramIndex];
        return (
          param.type === "Identifier" &&
          argument.type === "Identifier" &&
          argument.name === param.name
        );
      });
      if (!isPassthrough) return;
      context.report({
        node,
        messageId: "passthrough",
        data: { name: node.id.name, callee: call.callee.name },
      });
    },
  }),
});
