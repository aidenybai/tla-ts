import { defineRule } from "vite-plus/lint/plugins";
import { getCalleeName } from "./syntax";

const TIMERS = new Set(["setTimeout", "globalThis.setTimeout", "window.setTimeout"]);
const TEST_CALLS = new Set([
  "it",
  "test",
  "describe",
  "beforeAll",
  "beforeEach",
  "afterAll",
  "afterEach",
]);

export const noTimeouts = defineRule({
  meta: {
    messages: {
      hack: "Put `// HACK: reason` above this timeout, or remove it.",
      test: "Split this slow test instead of giving it a timeout.",
    },
  },
  create: (context) => ({
    CallExpression: (node) => {
      const calleeName = getCalleeName(node);
      if (calleeName === null) return;
      if (TIMERS.has(calleeName)) {
        const hasReason = context.sourceCode
          .getAllComments()
          .some(
            (comment) =>
              comment.value.trimStart().startsWith("HACK: ") &&
              comment.loc.end.line <= node.loc.start.line &&
              comment.loc.end.line >= node.loc.start.line - 1,
          );
        if (!hasReason) context.report({ node, messageId: "hack" });
        return;
      }
      if (!TEST_CALLS.has(calleeName.split(".")[0])) return;
      for (const argument of node.arguments) {
        const isTimeout =
          (argument.type === "Literal" && typeof argument.value === "number") ||
          (argument.type === "ObjectExpression" &&
            argument.properties.some(
              (property) =>
                property.type === "Property" &&
                property.key.type === "Identifier" &&
                property.key.name === "timeout",
            ));
        if (isTimeout) context.report({ node: argument, messageId: "test" });
      }
    },
  }),
});
