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

export const isTlaString = (text: string) =>
  [...text].every((character) => CHARACTERS.has(character.charCodeAt(0)));

export const getSourceString = (text: string) => {
  const patches: number[][] = [];
  const value = text.replace(/[^\t\n\f\r\x20-\x7e]/g, (character, position: number) => {
    patches.push([position + 1, character.charCodeAt(0)]);
    return "?";
  });
  return { value, patches };
};

// Node's GetErrorSource cuts its underline at 1020 characters and pads by the line's UTF-8 bytes.
export const NODE_UNDERLINE_WIDTH = 1020;

export const getNodeUnderline = (line: string, start: number, end: number) => {
  const bytes = new TextEncoder().encode(line);
  return Array.from({ length: Math.min(end, NODE_UNDERLINE_WIDTH) }, (_value, index) =>
    index >= start ? "^" : bytes[index] === 9 ? "\t" : " ",
  ).join("");
};

export const joinInHalves = <Item>(items: Item[], join: (left: Item, right: Item) => Item): Item =>
  items.length === 1
    ? items[0]
    : join(
        joinInHalves(items.slice(0, items.length >> 1), join),
        joinInHalves(items.slice(items.length >> 1), join),
      );

export const getPatches = (patches: number[][]): CodeNode =>
  patches.length === 0
    ? tuple([])
    : joinInHalves(
        patches.map((patch) => parenthesized(apply(":>", [numeral(patch[0]), numeral(patch[1])]))),
        (left, right) => parenthesized(apply("@@", [left, right])),
      );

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
