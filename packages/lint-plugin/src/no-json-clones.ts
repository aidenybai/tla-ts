import { defineRule } from "vite-plus/lint/plugins";
import { getCalleeName } from "./syntax";

export const noJsonClones = defineRule({
  meta: {
    messages: {
      clone:
        "Copy the value directly. A JSON round trip prints and parses it again, and loses undefined, bigints and Maps.",
    },
  },
  create: (context) => ({
    CallExpression: (node) => {
      if (getCalleeName(node) !== "JSON.parse") return;
      const argument = node.arguments[0];
      if (argument?.type === "CallExpression" && getCalleeName(argument) === "JSON.stringify") {
        context.report({ node, messageId: "clone" });
      }
    },
  }),
});
