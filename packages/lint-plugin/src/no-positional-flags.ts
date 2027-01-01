import { defineRule } from "vite-plus/lint/plugins";
import type { ESTree, Scope, Variable } from "vite-plus/lint/plugins";

const findVariable = (scope: Scope, name: string): Variable | undefined => {
  for (let current: Scope | null = scope; current; current = current.upper) {
    const variable = current.set.get(name);
    if (variable !== undefined) return variable;
  }
  return undefined;
};

const isFromLibrary = (scope: Scope, name: string): boolean => {
  const definition = findVariable(scope, name)?.defs[0];
  if (definition === undefined) return true;
  const node: ESTree.Node = definition.node;
  const source =
    node.type === "VariableDeclarator" &&
    node.id.type === "ObjectPattern" &&
    node.init?.type === "Identifier"
      ? findVariable(scope, node.init.name)?.defs[0]
      : definition;
  return (
    source?.type === "ImportBinding" &&
    source.parent?.type === "ImportDeclaration" &&
    !source.parent.source.value.startsWith(".")
  );
};

export const noPositionalFlags = defineRule({
  meta: {
    messages: {
      flag: "Take an options object with a named field instead of a bare `{{flag}}`, whose meaning the call doesn't show. In hot code, pass a named constant.",
    },
  },
  create: (context) => ({
    CallExpression: (node) => {
      if (node.callee.type !== "Identifier" || node.arguments.length < 2) return;
      const flags = node.arguments.filter(
        (argument) => argument.type === "Literal" && typeof argument.value === "boolean",
      );
      if (flags.length === 0) return;
      if (isFromLibrary(context.sourceCode.getScope(node), node.callee.name)) return;
      for (const flag of flags) {
        context.report({
          node: flag,
          messageId: "flag",
          data: { flag: context.sourceCode.getText(flag) },
        });
      }
    },
  }),
});
