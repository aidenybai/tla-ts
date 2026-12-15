import { decodeCodeUnits, getSequenceElements, type Value } from "../../values";
import {
  apply,
  boundIn,
  defineOperator,
  functionOf,
  ifThen,
  letIn,
  numeral,
  parenthesized,
  string,
  subscript,
  tuple,
  type CodeNode,
} from "./code-store";

export const CHARACTERS = new Map([
  [9, "\\t"],
  [10, "\\n"],
  [12, "\\f"],
  [13, "\\r"],
  ...Array.from(
    { length: 95 },
    (_value, index) =>
      [
        index + 32,
        index + 32 === 34 ? '\\"' : index + 32 === 92 ? "\\\\" : String.fromCharCode(index + 32),
      ] as const,
  ),
]);

export const isTlaString = (text: string) => {
  for (let index = 0; index < text.length; index++) {
    if (!CHARACTERS.has(text.charCodeAt(index))) return false;
  }
  return true;
};

export const getSourceString = (text: string) => {
  const patches: number[][] = [];
  const value = text.replace(/[^\t\n\f\r\x20-\x7e]/g, (character, position: number) => {
    patches.push([position + 1, character.charCodeAt(0)]);
    return "?";
  });
  return { value, patches };
};

const joinRange = <Item>(
  items: readonly Item[],
  start: number,
  end: number,
  join: (left: Item, right: Item) => Item,
): Item => {
  if (end - start === 1) return items[start];
  const middle = start + ((end - start) >> 1);
  return join(joinRange(items, start, middle, join), joinRange(items, middle, end, join));
};

export const joinInHalves = <Item>(
  items: readonly Item[],
  join: (left: Item, right: Item) => Item,
) => (items.length === 0 ? undefined : joinRange(items, 0, items.length, join));

export const getPatches = (patches: number[][]): CodeNode =>
  joinInHalves(
    patches.map((patch) => parenthesized(apply(":>", [numeral(patch[0]), numeral(patch[1])]))),
    (left, right) => parenthesized(apply("@@", [left, right])),
  ) ?? tuple([]);

export const getPatchedUnits = (text: string) => {
  const source = getSourceString(text);
  const units = apply("StringUnits", [string(source.value)]);
  return source.patches.length === 0
    ? units
    : letIn(
        [defineOperator("u", [], units), defineOperator("p", [], getPatches(source.patches))],
        functionOf(
          [boundIn("i", apply("DOMAIN", ["u"]))],
          ifThen(
            apply("\\in", ["i", apply("DOMAIN", ["p"])]),
            subscript("p", ["i"]),
            subscript("u", ["i"]),
          ),
        ),
      );
};

export const getUnitsText = (value: Value): string =>
  decodeCodeUnits(Array.from(getSequenceElements(value) ?? [], Number));

export const parsePrintedUnits = (text = ""): string =>
  decodeCodeUnits((text.match(/\d+/g) ?? []).map(Number));

export const getUnitsOf = (text: string) =>
  `<<${Array.from({ length: text.length }, (_value, index) => text.charCodeAt(index)).join(", ")}>>`;
