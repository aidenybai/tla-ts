import ts from "@typescript/typescript6";
import { LOWERED_TAG_PREFIX } from "../../contracts/lowered-tags";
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

/** The predicates whose writes the check drops. */
export const FREE_TAGS = new Set(["assume", "contract", "init", "invariant", "law"]);

export const INVARIANT_TAGS = new Set(["contract", "invariant", "law"]);

export const VALUE_TAGS = new Set([
  ...FREE_TAGS,
  ...TEMPORAL_TAGS.keys(),
  ...PREDICATE_TAGS.keys(),
  "always",
  "leadsTo",
  "target",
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

const REPLACED_TAGS = new Map([
  ["always", "Replace @always with TLA.always((before) => …)"],
  ["eventually", "Replace @eventually with TLA.eventually(() => …)"],
  ["alwaysEventually", "Replace @alwaysEventually with TLA.always(TLA.eventually(() => …))"],
  ["eventuallyAlways", "Replace @eventuallyAlways with TLA.eventually(TLA.always(() => …))"],
  ["leadsTo", "Replace @leadsTo with TLA.leadsTo(() => …, () => …)"],
  ["fair", "Replace @fair with TLA.fair(action)"],
  ["strongFair", "Replace @strongFair with TLA.strongFair(action)"],
  ["constraint", "Replace @constraint with TLA.constraint(() => …)"],
  ["actionConstraint", "Replace @actionConstraint with TLA.constraint((before) => …)"],
  ["view", "Replace @view with TLA.view(() => …)"],
  ["symmetric", "Replace @symmetric with TLA.symmetric<Type>()"],
  ["refines", 'Replace @refines with TLA.refines("./Spec.tla", () => ({ … }))'],
]);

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

const isMisspelled = (name: string) =>
  [...REPLACED_TAGS.keys()].some((known) => isOneTypoApart(name, known));

export const getTags = (node: ts.Node) =>
  new Map(
    ts.getJSDocTags(node).flatMap((tag): [string, string][] => {
      const name = tag.tagName.text;
      if (name.startsWith(LOWERED_TAG_PREFIX)) {
        return [
          [
            name.slice(LOWERED_TAG_PREFIX.length),
            ts.getTextOfJSDocComment(tag.comment)?.trim() ?? "",
          ],
        ];
      }
      const removal = REMOVED_TAGS.get(name) ?? REPLACED_TAGS.get(name);
      if (removal !== undefined) throw new TlaTypeScriptError(removal, tag);
      if (isMisspelled(name)) throw new TlaTypeScriptError(`Unknown tag: @${name}`, tag);
      return [];
    }),
  );

export const isSearchLimit = (node: ts.Node) => {
  const tags = getTags(node);
  return tags.has("view") || [...PREDICATE_TAGS.keys()].some((name) => tags.has(name));
};

const DOCUMENTED_ERROR =
  /(?:@throws\s*(?:\{\s*)?|\bThrows\s+(?:an?\s+)?`?)([A-Z]\w*Error)\b|@throws\s*\{\s*(never)\s*\}/g;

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
      REPLACED_TAGS.has(name) ||
      name.startsWith(LOWERED_TAG_PREFIX) ||
      isMisspelled(name),
  );
