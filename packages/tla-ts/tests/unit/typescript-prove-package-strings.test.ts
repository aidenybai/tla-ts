import { join } from "node:path";
import { describe, expect, it } from "vite-plus/test";
import { desugar } from "../../src/contracts/desugar";
import { compileSymbolicProofSpec } from "../../src/typescript/symbolic/proof";

const DIST = join(import.meta.dirname, "../../dist/index.js");

const tlaTs: typeof import("../../src") = await import(DIST);

const FILES = new Map([
  [
    "/node_modules/limit/package.json",
    '{"name":"limit","type":"module","exports":"./index.js","types":"index.d.ts"}',
  ],
  [
    "/node_modules/limit/index.js",
    `export const fits = (text, most) => typeof text === "string" && text.length <= most;
export const measure = (text, most) => text.length > most ? most : text.length;
export const mark = (text) => \`\${text}!\`;
export const gather = (texts, separator) => texts.join(separator);
`,
  ],
  [
    "/node_modules/limit/index.d.ts",
    `export declare const fits: (text: string, most: number) => boolean;
export declare const measure: (text: string, most: number) => number;
export declare const mark: (text: string) => string;
export declare const gather: (texts: string[], separator: string) => string;
`,
  ],
]);

const IMPORT = 'import { fits, gather, mark, measure } from "limit";\n';

const STORED = `${IMPORT}let last = "";
let size = 0;
export const save = (name: string) => {
  if (!fits(name, 8)) return;
  last = name;
  size = measure(name, 9);
};
export const isRight = () => size === last.length && fits(last, 8);
`;

const FIELD = `${IMPORT}let user = { name: "ab", size: 2 };
export const rename = (name: string) => {
  user = { name, size: measure(name, Infinity) };
};
export const isRight = () => user.size === user.name.length && (user.size > 0 || user.name === "");
`;

const LISTED = `${IMPORT}let mode: "on" | "off" = "on";
let last = "a";
export const flip = () => {
  mode = mode === "on" ? "off" : "on";
};
export const keep = () => {
  last = mode;
};
export const isRight = () => measure(last, 9) <= 3 && last.length > 0;
`;

const MIXED = `${IMPORT}let mode: "on" | "off" = "on";
let last = "";
let size = 2;
export const flip = () => {
  mode = mode === "on" ? "off" : "on";
  size = measure(mode, 9);
};
export const save = (word: string) => {
  if (fits(word, 2)) last = word;
};
export const isRight = () => size === mode.length && last.length < 3;
`;

const LAW = `import { TLA } from "tla";
${IMPORT}TLA.forall((text: string, most: number) => {
  TLA.assume(most > 0);
  return measure(text, most) <= text.length && (measure(text, most) > 0 || text === "");
});
`;

const JOINED = `${IMPORT}let line = "";
let size = 0;
export const add = (word: string) => {
  line += word;
  size += measure(word, Infinity);
};
export const end = () => {
  line = mark(line);
  size += 1;
};
export const isRight = () => line.length === size;
`;

const GROWN = `${IMPORT}let line = "";
let size = 0;
export const end = () => {
  line = mark(line);
  size += 1;
};
export const isRight = () => line.length === size;
`;

const LABELED = `${IMPORT}let mode: "on" | "off" = "on";
let label = "on!";
export const flip = () => {
  mode = mode === "on" ? "off" : "on";
  label = mark(mode);
};
export const isRight = () => label === mode + "!";
`;

const GATHERED = `import { TLA } from "tla";
${IMPORT}TLA.forall((left: string, right: string) => {
  const text = gather([left, right], "--");
  return text.length === left.length + right.length + 2 && gather([left, ""], "") === left;
});
`;

const compile = (source: string) =>
  compileSymbolicProofSpec({
    source: desugar(source, "spec.ts", "prove"),
    files: FILES,
    fileName: "spec.ts",
  });

const proveProgram = async (source: string, backends?: readonly "smt"[]) => {
  const result = await tlaTs.prove({ ...compile(source), workers: 2, cache: false, backends });
  expect(result.missingProofCount + result.omittedProofCount).toBe(0);
  const count = (...statuses: string[]) =>
    result.obligations.filter((obligation) => statuses.includes(obligation.status)).length;
  return {
    proved: count("proved"),
    failed: result.obligations.length - count("proved", "trivial"),
  };
};

describe("prove knows how long a string is that a package reads", () => {
  it.each([
    ["a string in the state", STORED],
    ["a string in an object", FIELD],
    ["a string with a few known values", LISTED],
    ["a string with known values beside one without", MIXED],
    ["a law of any string", LAW],
    ["strings that a package joins", JOINED],
    ["a string that only grows", GROWN],
    ["a joined string with a few known values", LABELED],
    ["a law of a joined list", GATHERED],
  ])("proves %s", async (_title, source) => {
    const result = await proveProgram(source);
    expect(result.failed).toBe(0);
    expect(result.proved).toBeGreaterThan(0);
  });

  it.each([
    ["a length that a package cuts off", STORED.replace("measure(name, 9)", "measure(name, 7)")],
    ["a wrong length in an object", FIELD.replace("size: 2", "size: 3")],
    ["a limit that one known value passes", LISTED.replace("<= 3", "<= 2")],
    ["a limit that is too low", MIXED.replace("last.length < 3", "last.length < 2")],
    ["a law that an empty string breaks", LAW.replace(' || text === ""', "")],
    ["a joined string that is counted wrong", JOINED.replace("size += 1;", "size += 2;")],
    ["a growing string that is counted wrong", GROWN.replace("size += 1;", "size += 2;")],
    ["a label that never changes", LABELED.replace("mark(mode)", 'mark("on")')],
    ["a law that forgets the separator", GATHERED.replace("right.length + 2", "right.length")],
  ])("fails %s", async (_title, source) => {
    expect((await proveProgram(source, ["smt"])).failed).toBe(1);
  });

  it("states no fact where a string's values are listed", () => {
    expect(compile(LISTED).source).not.toContain("AXIOM");
    expect(compile(LABELED).source).not.toContain("AXIOM");
    expect(compile(MIXED).source).toContain("AXIOM StringSequences");
    expect(compile(MIXED).source).not.toContain("StringJoins");
    expect(compile(LAW).source).toContain("BY StringSequences DEF");
  });
});
