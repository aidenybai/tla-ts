import { defineRule } from "vite-plus/lint/plugins";

const SCANS = new Set(["indexOf", "lastIndexOf", "findIndex", "includes"]);

export const noDomainScans = defineRule({
  meta: {
    messages: {
      scan: "Read a record's field at its shape's slot, or search a sorted domain by halves, instead of scanning `domain` with `{{method}}`.",
    },
  },
  create: (context) => ({
    CallExpression: (node) => {
      const callee = node.callee;
      if (callee.type !== "MemberExpression" || callee.computed) return;
      if (callee.property.type !== "Identifier" || !SCANS.has(callee.property.name)) return;
      const target = callee.object;
      if (target.type !== "MemberExpression" || target.computed) return;
      if (target.property.type !== "Identifier" || target.property.name !== "domain") return;
      context.report({ node, messageId: "scan", data: { method: callee.property.name } });
    },
  }),
});
