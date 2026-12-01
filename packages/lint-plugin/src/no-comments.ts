import { defineRule } from "vite-plus/lint/plugins";
import type { ESTree, SourceCode } from "vite-plus/lint/plugins";

const DIRECTIVE = /^[\s*/]*(?:eslint|oxlint|oxfmt|prettier|@ts-|@vite|@license|[@#]__|<reference)/;
const HACK = /^\s*HACK: \S/;
const DEVIATION = /^\s*Deviation from [^:]+: \S/;
const LINK = /https?:\/\/\S/;
const TOOL_QUIRK = /\b(?:TLC|SANY|tlapm|Z3|Zenon|Isabelle|V8|Node|Bun)\b/;

const isDocumentation = (comment: ESTree.Comment, sourceCode: SourceCode) => {
  if (comment.type !== "Block" || !comment.value.startsWith("*")) return false;
  const nextToken = sourceCode.getTokenAfter(comment);
  if (!nextToken) return false;
  if (nextToken.value === "export") return true;
  let node = sourceCode.getNodeByRangeIndex(nextToken.range[0]);
  while (node && node.range[0] === nextToken.range[0]) {
    if (node.type === "TSPropertySignature" || node.type === "TSMethodSignature") return true;
    node = node.parent;
  }
  return false;
};

const isContinuation = (
  comment: ESTree.Comment,
  previous: ESTree.Comment | undefined,
  sourceCode: SourceCode,
) =>
  previous?.type === "Line" &&
  comment.type === "Line" &&
  previous.loc.end.line + 1 === comment.loc.start.line &&
  sourceCode.getTokenBefore(comment)?.loc.end.line !== comment.loc.start.line &&
  !DIRECTIVE.test(previous.value);

export const noComments = defineRule({
  meta: {
    messages: {
      comment:
        "Delete this comment. Only tool directives, `HACK: reason`, `Deviation from <tool>: …`, links, one line on a tool's quirk and one-line JSDoc may stay.",
      paragraph:
        "Delete this paragraph or shorten it to one line. If a workaround needs a paragraph, fix the code.",
    },
  },
  create: (context) => ({
    Program: () => {
      const groups: ESTree.Comment[][] = [];
      for (const comment of context.sourceCode.getAllComments()) {
        const lastGroup = groups.at(-1);
        if (lastGroup && isContinuation(comment, lastGroup.at(-1), context.sourceCode)) {
          lastGroup.push(comment);
          continue;
        }
        groups.push([comment]);
      }
      for (const group of groups) {
        const firstComment = group[0];
        if (firstComment.type === "Shebang" || DIRECTIVE.test(firstComment.value)) continue;
        const text = group.map((comment) => comment.value).join("\n");
        const isAllowed =
          HACK.test(text) ||
          DEVIATION.test(text) ||
          LINK.test(text) ||
          TOOL_QUIRK.test(text) ||
          isDocumentation(firstComment, context.sourceCode);
        const isOneLine = !text.trim().includes("\n");
        if (isAllowed && isOneLine) continue;
        context.report({
          node: firstComment,
          messageId: isAllowed ? "paragraph" : "comment",
        });
      }
    },
  }),
});
