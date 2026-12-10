import { defineRule } from "vite-plus/lint/plugins";
import type { ESTree } from "vite-plus/lint/plugins";

const isOptional = (param: ESTree.ParamPattern) =>
  param.type === "AssignmentPattern" || (param.type === "Identifier" && Boolean(param.optional));

const DEFINED_ARGUMENTS = new Set([
  "ArrayExpression",
  "ArrowFunctionExpression",
  "BinaryExpression",
  "Literal",
  "NewExpression",
  "ObjectExpression",
  "TemplateLiteral",
]);

export const noUnpassedParameters = defineRule({
  meta: {
    messages: {
      always: "Every call passes this parameter. Remove its default and make it required.",
      never: "No call passes this parameter. Remove it.",
    },
  },
  create: (context) => ({
    VariableDeclarator: (node) => {
      if (node.init?.type !== "ArrowFunctionExpression") return;
      if (node.parent.parent?.type === "ExportNamedDeclaration") return;
      const callArguments: ESTree.Argument[][] = [];
      for (const reference of context.sourceCode.getDeclaredVariables(node)[0].references) {
        if (reference.init) continue;
        const call = reference.identifier.parent;
        if (call.type !== "CallExpression" || call.callee !== reference.identifier) return;
        if (call.arguments.some((argument) => argument.type === "SpreadElement")) return;
        callArguments.push(call.arguments);
      }
      if (callArguments.length === 0) return;
      for (const [paramIndex, param] of node.init.params.entries()) {
        if (!isOptional(param)) continue;
        if (callArguments.every((innerArguments) => innerArguments.length <= paramIndex)) {
          context.report({ node: param, messageId: "never" });
          continue;
        }
        const isAlwaysPassed = callArguments.every(
          (innerArguments) =>
            innerArguments.length > paramIndex &&
            DEFINED_ARGUMENTS.has(innerArguments[paramIndex].type),
        );
        if (isAlwaysPassed) context.report({ node: param, messageId: "always" });
      }
    },
  }),
});
