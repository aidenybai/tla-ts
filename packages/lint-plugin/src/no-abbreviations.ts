import { defineRule } from "vite-plus/lint/plugins";
import type { ESTree } from "vite-plus/lint/plugins";
import { isFunctionNode } from "./syntax";

const FULL_NAMES = new Map([
  ["acc", "accumulator"],
  ["arg", "argument"],
  ["arr", "array"],
  ["btn", "button"],
  ["buf", "buffer"],
  ["cfg", "config"],
  ["cnt", "count"],
  ["ctx", "context"],
  ["cur", "current"],
  ["curr", "current"],
  ["decl", "declaration"],
  ["dir", "directory"],
  ["elem", "element"],
  ["env", "environment"],
  ["err", "error"],
  ["evt", "event"],
  ["expr", "expression"],
  ["idx", "index"],
  ["len", "length"],
  ["msg", "message"],
  ["num", "number"],
  ["obj", "object"],
  ["opts", "options"],
  ["pos", "position"],
  ["prev", "previous"],
  ["ptr", "pointer"],
  ["req", "request"],
  ["res", "result"],
  ["ret", "result"],
  ["src", "source"],
  ["stmt", "statement"],
  ["str", "string"],
  ["sym", "symbol"],
  ["temp", "a name that says what it holds"],
  ["tmp", "a name that says what it holds"],
  ["tok", "token"],
  ["val", "value"],
]);

export const noAbbreviations = defineRule({
  meta: { messages: { abbreviation: "Name this `{{fullName}}` instead of `{{name}}`." } },
  create: (context) => {
    const check = (node: ESTree.Node) => {
      const binding = node.type === "AssignmentPattern" ? node.left : node;
      if (binding.type !== "Identifier") return;
      const fullName = FULL_NAMES.get(binding.name);
      if (fullName === undefined) return;
      context.report({
        node: binding,
        messageId: "abbreviation",
        data: { fullName, name: binding.name },
      });
    };
    return {
      VariableDeclarator: (node) => check(node.id),
      CatchClause: (node) => {
        if (node.param) check(node.param);
      },
      "ArrowFunctionExpression, FunctionDeclaration, FunctionExpression": (node) => {
        if (!isFunctionNode(node)) return;
        for (const param of node.params) check(param);
      },
    };
  },
});
