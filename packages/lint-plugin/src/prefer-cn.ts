import { defineRule } from "vite-plus/lint/plugins";

export const preferCn = defineRule({
  meta: { messages: { cn: "Merge these class names with `cn`." } },
  create: (context) => ({
    JSXAttribute: (node) => {
      if (node.name.name !== "className") return;
      if (node.value?.type !== "JSXExpressionContainer") return;
      const expression = node.value.expression;
      const isMerged =
        (expression.type === "TemplateLiteral" && expression.expressions.length > 0) ||
        (expression.type === "BinaryExpression" && expression.operator === "+");
      if (isMerged) context.report({ node, messageId: "cn" });
    },
  }),
});
