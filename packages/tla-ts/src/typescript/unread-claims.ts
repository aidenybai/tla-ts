import ts from "@typescript/typescript6";
import { LOWERED_TAG_PREFIX } from "../contracts/lowered-tags";
import { getValueSymbol, listExports } from "./proof-translate";
import { isOwnFile } from "./spec/dom-names";
import { INVARIANT_TAGS, TEMPORAL_TAGS } from "./spec/tags";

export const UNREAD_CLAIM = "tla-ts leaves out ";

const CLAIM_TAGS = new Set(
  [...INVARIANT_TAGS, ...TEMPORAL_TAGS.keys(), "always", "leadsTo", "refines"].map(
    (name) => `${LOWERED_TAG_PREFIX}${name}`,
  ),
);

const listClaims = (file: ts.SourceFile, checker: ts.TypeChecker) =>
  listExports(file, checker).flatMap((held) => {
    const node = getValueSymbol(checker, held.symbol)?.declarations?.[0];
    return node !== undefined &&
      ts.getJSDocTags(node).some((tag) => CLAIM_TAGS.has(tag.tagName.text))
      ? [{ name: held.path, node }]
      : [];
  });

export const listUnreadClaims = (
  entry: ts.SourceFile,
  files: readonly ts.SourceFile[],
  checker: ts.TypeChecker,
) => {
  const others = files.filter(
    (file) => file !== entry && isOwnFile(file) && file.text.includes(`@${LOWERED_TAG_PREFIX}`),
  );
  if (others.length === 0) return [];
  const read = new Set(listClaims(entry, checker).map((claim) => claim.node));
  return others.flatMap((file) =>
    listClaims(file, checker)
      .filter((claim) => claim.node.getSourceFile() === file && !read.has(claim.node))
      .map((claim) => `${claim.name} in ${file.fileName}, which ${entry.fileName} doesn't export`),
  );
};
