import ts from "@typescript/typescript6";
import { TlaTypeScriptError } from "../../errors";

export const TEMPORAL_TAGS = new Map([
  ["eventually", (value: string) => `<>(${value})`],
  ["alwaysEventually", (value: string) => `[]<>(${value})`],
  ["eventuallyAlways", (value: string) => `<>[](${value})`],
]);

export const PREDICATE_TAGS = new Map([
  ["constraint", "CONSTRAINTS"],
  ["actionConstraint", "ACTION_CONSTRAINTS"],
]);

export const PREVIOUS_STATE_TAGS = new Set(["always", "actionConstraint"]);

export const VALUE_TAGS = new Set([
  ...TEMPORAL_TAGS.keys(),
  ...PREDICATE_TAGS.keys(),
  "always",
  "leadsTo",
  "view",
  "refines",
]);

const REMOVED_TAGS = new Map([
  [
    "initially",
    "Remove @initially: call process.exit() at the top level where the model may not start",
  ],
  ["terminating", "Remove @terminating: call process.exit() in an action where the model may stop"],
  [
    "noDeadlock",
    "Remove @noDeadlock: export an action that only calls process.exit(), so the model may stop in any state",
  ],
  ["postcondition", "Remove @postcondition: tla-ts doesn't check a function after the search"],
]);

const KNOWN_TAGS = new Set([...VALUE_TAGS, "fair", "strongFair", "symmetric"]);

const isOneTypoApart = (name: string, other: string) => {
  const [shorter, longer] = name.length <= other.length ? [name, other] : [other, name];
  const start = [...shorter].findIndex((character, index) => character !== longer[index]);
  if (start === -1) return longer.length - shorter.length === 1;
  if (longer.length - shorter.length === 1) return shorter.slice(start) === longer.slice(start + 1);
  return (
    longer.length === shorter.length &&
    (shorter.slice(start + 1) === longer.slice(start + 1) ||
      (shorter[start] === longer[start + 1] &&
        shorter[start + 1] === longer[start] &&
        shorter.slice(start + 2) === longer.slice(start + 2)))
  );
};

export const getTags = (node: ts.Node) =>
  new Map(
    ts.getJSDocTags(node).flatMap((tag): [string, string][] => {
      const name = tag.tagName.text;
      const removal = REMOVED_TAGS.get(name);
      if (removal !== undefined) throw new TlaTypeScriptError(removal, tag);
      if (!KNOWN_TAGS.has(name)) {
        if ([...KNOWN_TAGS].some((known) => isOneTypoApart(name, known))) {
          throw new TlaTypeScriptError(`Unknown tag: @${name}`, tag);
        }
        return [];
      }
      return [[name, ts.getTextOfJSDocComment(tag.comment)?.trim() ?? ""]];
    }),
  );

export const isSearchLimit = (node: ts.Node) => {
  const tags = getTags(node);
  return tags.has("view") || [...PREDICATE_TAGS.keys()].some((name) => tags.has(name));
};

const DOCUMENTED_ERROR =
  /(?:@throws\s*\{?\s*|\bThrows\s+(?:an?\s+)?`?)([A-Z]\w*Error)\b|@throws\s*\{\s*(never)\s*\}/g;

export const getDocumentedErrors = (node: ts.Node) =>
  ts
    .getJSDocCommentsAndTags(node)
    .flatMap((doc) =>
      [...doc.getText().matchAll(DOCUMENTED_ERROR)].map((match) => match[1] ?? match[2]),
    );

const TAG_NAME = /@([\p{ID_Continue}$]+)/gu;

export const mayReadJsDoc = (text: string) =>
  text.search(DOCUMENTED_ERROR) !== -1 ||
  [...new Set(Array.from(text.matchAll(TAG_NAME), (match) => match[1]))].some(
    (name) =>
      REMOVED_TAGS.has(name) ||
      [...KNOWN_TAGS].some((known) => known === name || isOneTypoApart(name, known)),
  );
