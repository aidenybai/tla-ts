import { defineRule } from "vite-plus/lint/plugins";
import type { ESTree } from "vite-plus/lint/plugins";
import { getEnclosingFunction, getMethodName } from "./syntax";

const TEXT_METHODS = new Set([
  "endsWith",
  "includes",
  "indexOf",
  "match",
  "matchAll",
  "search",
  "startsWith",
]);
const PATTERN_METHODS = new Set(["exec", "test"]);
const EQUALITY = new Set(["===", "!=="]);
const ERROR_NAME = /^(?:error|cause|caught|thrown)$/;

const getMatchedError = (node: ESTree.Node | undefined) =>
  node?.type === "MemberExpression" &&
  !node.computed &&
  node.property.type === "Identifier" &&
  node.property.name === "message" &&
  node.object.type === "Identifier" &&
  ERROR_NAME.test(node.object.name)
    ? node.object.name
    : null;

export const noMessageMatching = defineRule({
  meta: {
    messages: {
      match:
        "Add a check next to `isStackOverflow` in src/errors.ts and call it. V8 and Node change the text of their errors between versions.",
    },
  },
  create: (context) => {
    const check = (node: ESTree.Node, message: ESTree.Node | undefined) => {
      const error = getMatchedError(message);
      if (error === null) return;
      const isOwn = new RegExp(`\\b${error}(?:: | instanceof )Tla[A-Z]`).test(
        context.sourceCode.getText(getEnclosingFunction(node) ?? node),
      );
      if (!isOwn) context.report({ node, messageId: "match" });
    };
    return {
      CallExpression: (node) => {
        const method = getMethodName(node);
        if (method === null || node.callee.type !== "MemberExpression") return;
        if (TEXT_METHODS.has(method)) check(node, node.callee.object);
        if (PATTERN_METHODS.has(method)) check(node, node.arguments[0]);
      },
      BinaryExpression: (node) => {
        if (!EQUALITY.has(node.operator)) return;
        check(node, getMatchedError(node.left) === null ? node.right : node.left);
      },
    };
  },
});
