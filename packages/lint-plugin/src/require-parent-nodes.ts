import { defineRule } from "vite-plus/lint/plugins";
import { getCalleeName } from "./syntax";

export const requireParentNodes = defineRule({
  meta: {
    messages: {
      parents:
        "Say whether to set parent nodes. Without `true`, `node.parent` is undefined, although its type says otherwise.",
    },
  },
  create: (context) => ({
    CallExpression: (node) => {
      if (getCalleeName(node) === "ts.createSourceFile" && node.arguments.length < 4)
        context.report({ node, messageId: "parents" });
    },
  }),
});
