import { defineRule } from "vite-plus/lint/plugins";
import type { ESTree } from "vite-plus/lint/plugins";
import { getEnclosingLoop, isFunctionNode, isWithin } from "./syntax";

const FINDS = new Set(["find", "findIndex"]);

const isEqualityTest = (callback: ESTree.Node): boolean => {
  if (!isFunctionNode(callback) || callback.params.length !== 1) return false;
  const body =
    callback.body?.type === "BlockStatement"
      ? callback.body.body.length === 1 && callback.body.body[0].type === "ReturnStatement"
        ? callback.body.body[0].argument
        : null
      : callback.body;
  return body?.type === "BinaryExpression" && (body.operator === "===" || body.operator === "==");
};

export const noLoopFinds = defineRule({
  meta: {
    messages: {
      find: "Index the array in a Map or array by this key once before the loop. `{{method}}` scans it on every pass.",
    },
  },
  create: (context) => ({
    CallExpression: (node) => {
      const callee = node.callee;
      if (callee.type !== "MemberExpression" || callee.computed) return;
      if (callee.property.type !== "Identifier" || !FINDS.has(callee.property.name)) return;
      if (callee.object.type !== "Identifier" || !isEqualityTest(node.arguments[0])) return;
      const loop = getEnclosingLoop(node);
      if (loop === null) return;
      const receiver = context.sourceCode
        .getScope(node)
        .references.find((reference) => reference.identifier === callee.object)?.resolved;
      const isLoopVarying =
        receiver !== undefined &&
        receiver !== null &&
        (receiver.defs.some((definition) => isWithin(definition.node, loop)) ||
          receiver.references.some(
            (reference) => reference.isWrite() && isWithin(reference.identifier, loop),
          ));
      if (!isLoopVarying) {
        context.report({ node, messageId: "find", data: { method: callee.property.name } });
      }
    },
  }),
});
