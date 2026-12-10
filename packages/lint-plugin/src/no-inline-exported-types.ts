import { defineRule } from "vite-plus/lint/plugins";

export const noInlineExportedTypes = defineRule({
  meta: { messages: { inline: "Make this object type an interface, since an export uses it." } },
  create: (context) => ({
    "ExportNamedDeclaration > VariableDeclaration > VariableDeclarator > ArrowFunctionExpression": (
      node,
    ) => {
      if (node.type !== "ArrowFunctionExpression") return;
      const annotations = [
        ...node.params.map((param) => {
          if (param.type === "TSParameterProperty") return null;
          return param.type === "AssignmentPattern"
            ? param.left.typeAnnotation
            : param.typeAnnotation;
        }),
        node.returnType,
      ];
      for (const annotation of annotations) {
        if (annotation?.typeAnnotation.type !== "TSTypeLiteral") continue;
        context.report({ node: annotation, messageId: "inline" });
      }
    },
  }),
});
