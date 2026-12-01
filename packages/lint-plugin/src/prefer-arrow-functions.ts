import { defineRule } from "vite-plus/lint/plugins";
import type { ESTree } from "vite-plus/lint/plugins";
import { isFunctionNode } from "./syntax";

interface FunctionFrame {
  node: ESTree.Node;
  hasOwnContext: boolean;
}

const isMethod = (node: ESTree.Function) =>
  node.parent.type === "MethodDefinition" ||
  (node.parent.type === "Property" && (node.parent.method || node.parent.kind !== "init"));

const isOverloaded = (node: ESTree.Function) => {
  const statement =
    node.parent.type === "ExportNamedDeclaration" || node.parent.type === "ExportDefaultDeclaration"
      ? node.parent
      : node;
  if (statement.parent?.type !== "Program" && statement.parent?.type !== "BlockStatement") {
    return false;
  }
  return statement.parent.body.some((sibling) => {
    const declaration =
      sibling.type === "ExportNamedDeclaration" || sibling.type === "ExportDefaultDeclaration"
        ? sibling.declaration
        : sibling;
    return declaration?.type === "TSDeclareFunction" && declaration.id?.name === node.id?.name;
  });
};

export const preferArrowFunctions = defineRule({
  meta: { messages: { arrow: "Write this as an arrow function." } },
  create: (context) => {
    const frames: FunctionFrame[] = [];
    const markOwnContext = () => {
      const frame = frames.findLast(
        (innerFrame) => innerFrame.node.type !== "ArrowFunctionExpression",
      );
      if (frame) frame.hasOwnContext = true;
    };
    const exit = (node: ESTree.Node) => {
      const frame = frames.pop();
      if (!isFunctionNode(node) || node.type === "ArrowFunctionExpression") return;
      if (frame?.hasOwnContext || node.generator || isMethod(node) || isOverloaded(node)) return;
      const isRecursiveExpression =
        node.type === "FunctionExpression" &&
        node.id !== null &&
        context.sourceCode
          .getDeclaredVariables(node)
          .some((variable) => variable.name === node.id?.name && variable.references.length > 0);
      if (isRecursiveExpression) return;
      if (node.returnType?.typeAnnotation.type === "TSTypePredicate") return;
      if (node.params.some((param) => param.type === "Identifier" && param.name === "this")) return;
      context.report({ node, messageId: "arrow" });
    };
    const enter = (node: ESTree.Node) => {
      frames.push({ node, hasOwnContext: false });
    };
    return {
      FunctionDeclaration: enter,
      FunctionExpression: enter,
      ArrowFunctionExpression: enter,
      ClassBody: enter,
      ThisExpression: markOwnContext,
      MetaProperty: markOwnContext,
      Identifier: (node) => {
        if (node.name === "arguments") markOwnContext();
      },
      "FunctionDeclaration:exit": exit,
      "FunctionExpression:exit": exit,
      "ArrowFunctionExpression:exit": exit,
      "ClassBody:exit": exit,
    };
  },
});
