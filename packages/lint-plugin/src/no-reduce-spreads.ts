import { defineRule } from "vite-plus/lint/plugins";
import type { ESTree } from "vite-plus/lint/plugins";
import { type FunctionNode, getEnclosingFunction, getMethodName, isSpreadOf } from "./syntax";

const getAccumulatorName = (reducer: FunctionNode): string | null => {
  const call = reducer.parent;
  if (call?.type !== "CallExpression" || call.arguments[0] !== reducer) return null;
  if (getMethodName(call) !== "reduce") return null;
  const seed = call.arguments[1];
  if (seed?.type !== "ArrayExpression" && seed?.type !== "ObjectExpression") return null;
  const accumulator = reducer.params[0];
  return accumulator?.type === "Identifier" ? accumulator.name : null;
};

const isGrowingCopy = (literal: ESTree.ArrayExpression | ESTree.ObjectExpression, name: string) => {
  const members = literal.type === "ArrayExpression" ? literal.elements : literal.properties;
  const isAccumulator = (member: (typeof members)[number]) => isSpreadOf(member, name);
  return members.some(isAccumulator) && members.some((member) => !isAccumulator(member));
};

export const noReduceSpreads = defineRule({
  meta: {
    messages: {
      spread:
        "Add to the accumulator and return it. Spreading it copies the whole result each step.",
    },
  },
  create: (context) => {
    const check = (reducer: FunctionNode | null, value: ESTree.Expression) => {
      const name = reducer && getAccumulatorName(reducer);
      if (!name) return;
      const pending = [value];
      for (let node = pending.pop(); node; node = pending.pop()) {
        if (node.type === "ConditionalExpression") {
          pending.push(node.alternate, node.consequent);
        } else if (node.type === "ParenthesizedExpression") {
          pending.push(node.expression);
        } else if (
          (node.type === "ArrayExpression" || node.type === "ObjectExpression") &&
          isGrowingCopy(node, name)
        ) {
          context.report({ node, messageId: "spread" });
        }
      }
    };
    return {
      ArrowFunctionExpression: (node) => {
        if (node.expression && node.body.type !== "BlockStatement") check(node, node.body);
      },
      ReturnStatement: (node) => {
        if (node.argument) check(getEnclosingFunction(node), node.argument);
      },
    };
  },
});
