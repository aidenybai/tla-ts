import { describe, expect, it } from "vite-plus/test";
import { desugar } from "../../src/contracts/desugar";
import { compileSymbolicProofSpec } from "../../src/typescript/symbolic/proof";

const PROVED = /\nreadContract ==\n {2}TRUE\n/;

const isProved = (body: string, claim: string) => {
  const source = desugar(
    `import { TLA } from "tla";
interface Note {
  text?: string;
}
let count = 0;
export const step = () => {
  count = 1 - count;
};
export const read = (note: Note, box: { inner: Note }) => {
  ${body}
};
TLA.contract(read, ({ args, exit, pre }) => exit.ok && ${claim});
`,
    "spec.ts",
    "prove",
  );
  return PROVED.test(compileSymbolicProofSpec({ source, fileName: "spec.ts" }).source);
};

describe("an optional property of an argument", () => {
  it.each([
    ['return "text" in note;', "exit.value === true"],
    ['return "text" in note;', "exit.value === false"],
    ['return Object.hasOwn(note, "text");', "exit.value === true"],
    ['return note.hasOwnProperty("text");', "exit.value === true"],
    ['return Reflect.has(note, "text");', "exit.value === true"],
    ['return "text" in box.inner;', "exit.value === true"],
    ['void (note as any).other; return "other" in note;', "exit.value === true"],
    [
      'Object.defineProperty(note, "text", { value: "b" }); return Object.getOwnPropertyDescriptor(note, "text")!.writable;',
      "exit.value === true",
    ],
  ])("may be missing: %s", (body, claim) => {
    expect(isProved(body, claim)).toBe(false);
  });

  it.each([
    ["", "!TLA.eq(args[0], {})"],
    ["", "TLA.eq(args[0], { text: args[0].text })"],
    ["note.text = note.text;", "TLA.eq(args[0], pre(() => args[0]))"],
    ["note.text = note.text;", "TLA.unchanged(() => args[0])"],
    ["note.text = note.text;", "TLA.modifies(() => [])"],
  ])("tells a missing key from one that holds undefined: %s %s", (body, claim) => {
    expect(isProved(body, claim)).toBe(false);
  });

  it.each([
    ['return "text" in note ? (note.text ?? "") : "";', 'exit.value === (args[0].text ?? "")'],
    ['return "text" in note || note.text === undefined;', "exit.value === true"],
    ['return ("text" in note) === ("text" in note);', "exit.value === true"],
    ['if (note.text === undefined) return true; return "text" in note;', "exit.value === true"],
    ['note.text = undefined; return "text" in note;', "exit.value === true"],
    ['return "text" in note;', 'exit.value === ("text" in args[0])'],
    ['return "text" in note;', "TLA.modifies(() => [])"],
    ["", "args[0].text === undefined || TLA.eq(args[0], { text: args[0].text })"],
    ["if (note.text !== undefined) note.text = note.text;", "TLA.unchanged(() => args[0])"],
  ])("still proves %s %s", (body, claim) => {
    expect(isProved(body, claim)).toBe(true);
  });
});
