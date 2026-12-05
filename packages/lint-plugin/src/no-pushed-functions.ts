import { defineRule } from "vite-plus/lint/plugins";

const STORING_CALLS = new Set(["createSortedFunction", "createSortedRecord"]);

export const noPushedFunctions = defineRule({
  meta: {
    messages: {
      pushed:
        "Allocate `{{name}}` at its final size. `push` leaves up to 17 empty slots in every function that stores it.",
    },
  },
  create: (context) => ({
    VariableDeclarator: (node) => {
      if (node.id.type !== "Identifier" || node.init?.type !== "ArrayExpression") return;
      if (node.init.elements.length > 0) return;
      const references = context.sourceCode.getDeclaredVariables(node)[0].references;
      const isPushed = references.some((reference) => {
        const member = reference.identifier.parent;
        return (
          member.type === "MemberExpression" &&
          member.object === reference.identifier &&
          !member.computed &&
          member.property.type === "Identifier" &&
          member.property.name === "push" &&
          member.parent.type === "CallExpression" &&
          member.parent.callee === member
        );
      });
      const isStored = references.some((reference) => {
        const call = reference.identifier.parent;
        return (
          call.type === "CallExpression" &&
          call.arguments.some((argument) => argument === reference.identifier) &&
          call.callee.type === "Identifier" &&
          STORING_CALLS.has(call.callee.name)
        );
      });
      if (isPushed && isStored) {
        context.report({ node, messageId: "pushed", data: { name: node.id.name } });
      }
    },
  }),
});
