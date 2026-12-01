import { defineRule } from "vite-plus/lint/plugins";
import { isInsideFunction, isReassigned } from "./syntax";

const COLLECTIONS = new Set(["Map", "Set", "WeakMap", "WeakSet"]);
const MUTATING_METHODS = new Set(["set", "add", "delete", "clear", "push", "pop", "shift"]);

export const noModuleState = defineRule({
  meta: {
    messages: { state: "Pass `{{name}}` explicitly instead of keeping mutable state in a module." },
  },
  create: (context) => ({
    "Program > VariableDeclaration, Program > ExportNamedDeclaration > VariableDeclaration": (
      node,
    ) => {
      if (node.type !== "VariableDeclaration") return;
      for (const declarator of node.declarations) {
        if (declarator.id.type !== "Identifier") continue;
        const variable = context.sourceCode.getDeclaredVariables(declarator)[0];
        const isCollection =
          (declarator.init?.type === "NewExpression" &&
            declarator.init.callee.type === "Identifier" &&
            COLLECTIONS.has(declarator.init.callee.name)) ||
          declarator.init?.type === "ArrayExpression";
        const isMutated =
          isCollection &&
          variable.references.some((reference) => {
            const member = reference.identifier.parent;
            return (
              member.type === "MemberExpression" &&
              member.object === reference.identifier &&
              member.property.type === "Identifier" &&
              MUTATING_METHODS.has(member.property.name) &&
              member.parent.type === "CallExpression" &&
              member.parent.callee === member &&
              isInsideFunction(member)
            );
          });
        if (!isMutated && !isReassigned(variable)) continue;
        context.report({
          node: declarator,
          messageId: "state",
          data: { name: declarator.id.name },
        });
      }
    },
  }),
});
