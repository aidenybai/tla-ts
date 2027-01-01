import { defineRule } from "vite-plus/lint/plugins";
import type { ESTree } from "vite-plus/lint/plugins";

const NEWER_METHODS = new Set([
  "fromBase64",
  "fromHex",
  "getOrInsert",
  "getOrInsertComputed",
  "setFromBase64",
  "setFromHex",
  "toBase64",
  "toHex",
]);

const NEWER_MEMBERS = new Set([
  "Atomics.pause",
  "Error.isError",
  "Intl.DurationFormat",
  "Iterator.concat",
  "Math.f16round",
  "Math.sumPrecise",
  "Promise.try",
  "RegExp.escape",
]);

const NEWER_CLASSES = new Set([
  "AsyncDisposableStack",
  "DisposableStack",
  "Float16Array",
  "SuppressedError",
  "URLPattern",
]);

const getNewerName = (callee: ESTree.Node) => {
  if (callee.type === "Identifier") return NEWER_CLASSES.has(callee.name) ? callee.name : null;
  if (callee.type !== "MemberExpression" || callee.computed || callee.optional) return null;
  if (callee.property.type !== "Identifier") return null;
  const name = callee.property.name;
  const member = callee.object.type === "Identifier" ? `${callee.object.name}.${name}` : name;
  return NEWER_MEMBERS.has(member) ? member : NEWER_METHODS.has(name) ? name : null;
};

export const noNewerNodeApis = defineRule({
  meta: {
    messages: {
      newer:
        "Node 22 has no `{{name}}`. Read it with `Reflect.get`, and fall back where it is undefined.",
    },
  },
  create: (context) => {
    const check = (node: ESTree.CallExpression | ESTree.NewExpression) => {
      if (node.type === "CallExpression" && node.optional) return;
      const name = getNewerName(node.callee);
      if (name !== null) context.report({ node: node.callee, messageId: "newer", data: { name } });
    };
    return { CallExpression: check, NewExpression: check };
  },
});
