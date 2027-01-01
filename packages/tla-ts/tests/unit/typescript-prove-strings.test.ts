import { join } from "node:path";
import { describe, expect, it } from "vite-plus/test";
import { compileProofSpec } from "../../src/typescript/proof";

const DIST = join(import.meta.dirname, "../../dist/index.js");

const tlaTs: typeof import("../../src") = await import(DIST);

const SHORT = `let text = "";
let left = 0;
export const save = (right: string) => {
  if (right.length > 3) return;
  text = right;
  left = right.length;
};
export const isRight = () => text.length <= 3 && left === text.length;
`;

const NAMED = `let isNamed = false;
let name = "";
export const save = (next: string) => {
  name = next;
  isNamed = next.length > 0;
};
export const isRight = () => isNamed === (name !== "");
`;

const JOINED = String.raw`let line = "a\\\"b";
let size = 4;
export const add = (word: string) => {
  line += word;
  size += word.length;
};
export const mark = () => {
  line = line + "!";
  size += 1;
};
export const isRight = () => line.length === size && size >= 4;
`;

const SWAPPED = `let last = "";
let other = "ab";
let size = 0;
export const save = (word: string) => {
  if (word === last) return;
  other = word;
  last = word;
  size = other.length;
};
export const reset = () => {
  last = "";
  other = "ab";
  size = 0;
};
export const isRight = () => size === last.length;
`;

const getUnproved = async (source: string) => {
  const spec = compileProofSpec({ source, fileName: "strings.ts" });
  const result = await tlaTs.prove({ ...spec, workers: 2, cache: false });
  expect(result.missingProofCount + result.omittedProofCount).toBe(0);
  return result.obligations.filter(
    (obligation) => obligation.status !== "proved" && obligation.status !== "trivial",
  );
};

describe("prove knows how long a string is", () => {
  it.each([
    ["a limit on a string's length", SHORT],
    ["a string that is empty where its length is 0", NAMED],
    ["the length of strings that are joined", JOINED],
    ["the length of a string that is written next to an empty one", SWAPPED],
  ])("proves %s", async (_title, source) => {
    expect(await getUnproved(source)).toEqual([]);
  });

  it.each([
    ["a limit that is too low", SHORT.replace("text.length <= 3", "text.length <= 2")],
    ["a length that is never 0", NAMED.replace("next.length > 0", "next.length >= 0")],
    ["a joined string that is counted as one character", JOINED.replace("+= word.length", "+= 1")],
    ["a wrong length next to an empty string", SWAPPED.replace("size = other.length", "size = 2")],
    ["a wrong length at the start", JOINED.replace("size = 4", "size = 5")],
  ])("fails %s", async (_title, source) => {
    expect(await getUnproved(source)).not.toEqual([]);
  });

  it("states each fact only where a step needs it", () => {
    expect(compileProofSpec({ source: JOINED, fileName: "strings.ts" }).source)
      .toContain(String.raw`
AXIOM StringSequences == /\ \A text \in STRING : Len(text) \in Nat /\ (Len(text) = 0 <=> text = "")
                         /\ Len("!") = 1
                         /\ Len("a\\\"b") = 4

AXIOM StringJoins == \A left, right \in STRING : left \o right \in STRING /\ Len(left \o right) = Len(left) + Len(right)

VARIABLES line, size
`);
    const swapped = compileProofSpec({ source: SWAPPED, fileName: "strings.ts" }).source;
    expect(swapped).toContain(
      'text = "")\n                         /\\ Len("ab") = 2\n\nVARIABLES',
    );
    expect(swapped).not.toContain("StringJoins");
    const mixed = compileProofSpec({
      source: SWAPPED.replace("last = word", 'last = word + ""'),
      fileName: "strings.ts",
    }).source;
    expect(mixed).toContain("BY <2>1, StringSequences, StringJoins DEF");
    expect(mixed).toContain("BY <2>2, StringSequences DEF");
    const source = 'let last = "";\nexport const save = (name: string) => { last = name; };\n';
    expect(compileProofSpec({ source, fileName: "strings.ts" }).source).not.toContain("AXIOM");
  });
});
