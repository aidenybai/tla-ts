import { defineRule } from "vite-plus/lint/plugins";
import type { ESTree } from "vite-plus/lint/plugins";
import { type FunctionNode, isFunctionNode } from "./syntax";

// The accumulator's name, where the function is the reducer of a reduce seeded with a fresh
// array or object.
const getAccumulatorName = (reducer: FunctionNode): string | null => {
  const call = reducer.parent;
  if (call?.type !== "CallExpression" || call.arguments[0] !== reducer) return null;
  const callee = call.callee;
  if (callee.type !== "MemberExpression" || callee.computed) return null;
  if (callee.property.type !== "Identifier" || callee.property.name !== "reduce") return null;
  const seed = call.arguments[1];
  if (seed?.type !== "ArrayExpression" && seed?.type !== "ObjectExpression") return null;
  const accumulator = reducer.params[0];
  return accumulator?.type === "Identifier" ? accumulator.name : null;
};

// The array or object literals an expression evaluates to.
const getLiterals = (value: ESTree.Expression): ESTree.Expression[] =>
  value.type === "ArrayExpression" || value.type === "ObjectExpression"
    ? [value]
    : value.type === "ParenthesizedExpression"
      ? getLiterals(value.expression)
      : value.type === "ConditionalExpression"
        ? [...getLiterals(value.consequent), ...getLiterals(value.alternate)]
        : [];

// Whether the literal copies the accumulator and adds to it.
const isGrowingCopy = (literal: ESTree.Expression, name: string): boolean => {
  const members =
    literal.type === "ArrayExpression"
      ? literal.elements
      : literal.type === "ObjectExpression"
        ? literal.properties
        : [];
  const isAccumulator = (member: (typeof members)[number]) =>
    member?.type === "SpreadElement" &&
    member.argument.type === "Identifier" &&
    member.argument.name === name;
  return members.some(isAccumulator) && members.some((member) => !isAccumulator(member));
};

const getEnclosingFunction = (node: ESTree.Node): FunctionNode | null => {
  let ancestor: ESTree.Node | null = node.parent;
  while (ancestor && !isFunctionNode(ancestor)) ancestor = ancestor.parent;
  return ancestor;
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
      for (const literal of getLiterals(value)) {
        if (isGrowingCopy(literal, name)) context.report({ node: literal, messageId: "spread" });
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
