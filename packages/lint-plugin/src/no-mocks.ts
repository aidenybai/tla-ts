import { defineRule } from "vite-plus/lint/plugins";
import { getCalleeName } from "./syntax";

const MOCKS = new Set([
  "vi.fn",
  "vi.mock",
  "vi.doMock",
  "vi.spyOn",
  "vi.stubGlobal",
  "vi.stubEnv",
  "vi.useFakeTimers",
]);

export const noMocks = defineRule({
  meta: { messages: { mock: "Test the real behavior instead of calling `{{name}}`." } },
  create: (context) => ({
    CallExpression: (node) => {
      const name = getCalleeName(node);
      if (name !== null && MOCKS.has(name)) {
        context.report({ node, messageId: "mock", data: { name } });
      }
    },
  }),
});
