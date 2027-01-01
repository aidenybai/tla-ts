import { defineRule } from "vite-plus/lint/plugins";
import type { ESTree } from "vite-plus/lint/plugins";
import { getCalleeName } from "./syntax";

const COPIERS = new Set([
  "JSON.stringify",
  "Object.assign",
  "Object.entries",
  "Object.values",
  "structuredClone",
]);

const isChildEnvironment = (value: ESTree.Node) => {
  let holder: ESTree.Node | null = value;
  while (holder?.type === "ObjectExpression" || holder?.type === "ConditionalExpression")
    holder = holder.parent;
  return (
    holder?.type === "Property" && holder.key.type === "Identifier" && holder.key.name === "env"
  );
};

const isCopied = (node: ESTree.Node) =>
  node.parent?.type === "SpreadElement"
    ? !isChildEnvironment(node.parent.parent)
    : node.parent?.type === "CallExpression" &&
      COPIERS.has(getCalleeName(node.parent) ?? "") &&
      node.parent.callee !== node;

export const noWholeEnv = defineRule({
  meta: {
    messages: {
      whole:
        "Read the variables you need by name. All of process.env holds the user's secrets, so pass it only as the `env` of a child process.",
    },
  },
  create: (context) => ({
    MemberExpression: (node) => {
      if (node.object.type !== "Identifier" || node.object.name !== "process") return;
      if (node.property.type !== "Identifier" || node.property.name !== "env") return;
      if (isCopied(node)) context.report({ node, messageId: "whole" });
    },
  }),
});
