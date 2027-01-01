import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import ts from "@typescript/typescript6";
import { describe, expect, it, onTestFinished } from "vite-plus/test";
import { frameModel } from "../../src/typescript/spec/frame";
import { getClassInstances, getInstanceText } from "../../src/typescript/spec/instances";

const PROGRAM = `import { isOther } from "./lib.ts";
interface Item { id: string }
const known = new Set(["zebra-7"]);
const isKnown = (id: string) => known.has(id);
let last = 0;
const mark = (isMarked: boolean) => { if (isMarked) last = 1; };
`;

const LIBRARY = `export const others = new Set(["zebra-7"]);
export const isOther = (id: string) => others.has(id);
class Filled extends Set<string> { constructor() { super(["zebra-7"]); } }
export { Filled as Set };
`;

const OWN_SET = `let last = 0;
const mark = (isMarked: boolean) => { if (isMarked) last = 1; };
class Set extends globalThis.Set<string> { constructor() { super(["zebra-7"]); } }
`;

const SHELF = `declare class Shelf extends Set<string> { constructor(); }
`;

const GLOBAL_SHELF = `/// <reference path="./shelf.d.ts" />
let last = 0;
const mark = (isMarked: boolean) => { if (isMarked) last = 1; };
`;

const writeProgram = (source: string, start = PROGRAM) => {
  const directory = mkdtempSync(join(tmpdir(), "tla-ts-passed-lookups-"));
  onTestFinished(() => rmSync(directory, { recursive: true }));
  writeFileSync(join(directory, "lib.ts"), LIBRARY);
  writeFileSync(join(directory, "shelf.d.ts"), SHELF);
  const fileName = join(directory, "model.ts");
  const program = `${start}${source}`;
  writeFileSync(fileName, program);
  return { fileName, program };
};

const getLines = (source: string, start?: string) => {
  const written = writeProgram(source, start);
  const instances = getClassInstances(
    ts.createSourceFile(written.fileName, written.program, ts.ScriptTarget.Latest, true),
  );
  const frame = frameModel(
    `${written.program}${getInstanceText(instances, { isTyped: true })}`,
    written.fileName,
    {
      instances,
    },
  );
  if (frame.kind !== "framed") throw new Error("The test can't frame its program");
  return frame.notes.filter((line) => line.includes("may miss"));
};

const getLine = (names: string) =>
  `tla-ts may miss what these functions do with a value that the program holds in a collection or a variable: ${names}`;

describe("a lookup of a value that tla-ts doesn't follow", () => {
  it.each([
    [
      "a field of the parameter",
      "export const read = (item: Item) => mark(known.has(item.id));",
      "known",
    ],
    [
      "a destructured parameter",
      "export const read = ({ id }: Item) => mark(known.has(id));",
      "known",
    ],
    [
      "a destructured variable that a helper looks up",
      "export const read = (item: Item) => { const { id } = item; mark(isKnown(id)); };",
      "known",
    ],
    [
      "an object that holds the parameter",
      "const isItem = (item: Item) => known.has(item.id);\nexport const read = (id: string) => mark(isItem({ id }));",
      "known",
    ],
    [
      "a parameter that a helper in another file looks up",
      "export const read = (id: string) => mark(isOther(id));",
      "others",
    ],
    [
      "a parameter that a method looks up",
      "const holder = { isKnown(id: string) { return known.has(id); } };\nexport const read = (id: string) => mark(holder.isKnown(id));",
      "known",
    ],
    [
      "a parameter that a function with another name looks up",
      "const holder = { isKnown };\nexport const read = (id: string) => mark(holder.isKnown(id));",
      "known",
    ],
    [
      "a conditional value",
      'export const read = (id: string | null) => mark(known.has(id ?? "a"));',
      "known",
    ],
    [
      "a variable that the function assigns",
      'export const read = (id: string) => { let copy = "a"; if (last === 0) copy = id; mark(known.has(copy)); };',
      "known",
    ],
    [
      "the parameter of a callback",
      "export const read = (ids: string[]) => mark(ids.some((id) => known.has(id)));",
      "known",
    ],
    [
      "the parameter of a helper that is the callback",
      "export const read = (ids: string[]) => mark(ids.some(isKnown));",
      "known",
    ],
    [
      "an element of the parameter",
      "export const read = (ids: string[]) => { for (const id of ids) mark(known.has(id)); };",
      "known",
    ],
    [
      "a parameter that a function inside it looks up",
      "export const read = (id: string) => { const isIn = (value: string) => known.has(value); mark(isIn(id)); };",
      "known",
    ],
    [
      "a WeakMap key that no caller gets for certain",
      "const notes = new WeakMap<Item, number>([[{ id: 'zebra-7' }, 1]]);\nconst lookUp = (item: Item) => notes.get(item);\nexport const read = (item: Item) => mark(lookUp(item) === 1);",
      "notes",
    ],
    [
      "a comparison of a field with an object that an export returns",
      'interface Box { item: Item }\nconst root: Item = { id: "a" };\nexport const getRoot = () => root;\nexport const read = (box: Box) => mark(root === box.item);',
      "root",
    ],
    [
      "two collections",
      "const box = { ids: new Set<string>() };\nexport const read = (item: Item) => mark(known.has(item.id) || box.ids.has(item.id) || known.has(item.id));",
      "known, box.ids",
    ],
  ])("gets a line for %s", (_title, source, collections) => {
    expect(getLines(source)).toEqual([getLine(`read (${collections})`)]);
  });

  it("gets a line for a global class that can start filled", () => {
    const source = `const shelf: ReadonlySet<string> = new Shelf();
let current = "";
export const choose = (id: string) => { current = id; };
export const check = () => mark(shelf.has(current));`;
    expect(getLines(source, GLOBAL_SHELF)).toEqual([getLine("choose (shelf)")]);
  });

  it("gets a line for a collection of a class instance", () => {
    expect(
      getLines(`export class Items {
  private ids = new Set(["zebra-7"]);
  read(item: Item) { mark(this.ids.has(item.id)); }
}`),
    ).toEqual([getLine("Items.read (this.ids)")]);
  });

  it.each([
    [
      "a parameter that a constructor looks up",
      "class Entry { isIn: boolean; constructor(id: string) { this.isIn = known.has(id); } }\nexport const read = (id: string) => mark(new Entry(id).isIn);",
      "read (known)",
      ["read"],
    ],
    [
      "a parameter that an inherited constructor looks up",
      "class Entry { isIn: boolean; constructor(id: string) { this.isIn = known.has(id); } }\nconst Middle = class extends Entry {};\nclass Last extends Middle {}\nexport const read = (id: string) => mark(new Last(id).isIn);",
      "read (known)",
      ["read"],
    ],
    [
      "a parameter property that the constructor looks up",
      "class Entry { isIn: boolean; constructor(readonly id: string) { this.isIn = known.has(id); } }\nexport const read = (id: string) => mark(new Entry(id).isIn);",
      "read (known)",
      ["read"],
    ],
    [
      "a parameter that another function looks up",
      'let current = "";\nexport const check = () => mark(known.has(current));\nexport const choose = (id: string) => { current = id; };',
      "choose (known)",
      ["choose", "check"],
    ],
    [
      "a parameter that a helper stores and another helper looks up",
      'let current = "";\nconst store = (id: string) => { current = id; };\nexport const choose = (id: string) => store(id);\nexport const check = () => mark(isOther(current));',
      "choose (others)",
      ["choose", "check"],
    ],
    [
      "a parameter in a property of a variable",
      'const state = { inner: { current: "" } };\nexport const choose = (id: string) => { state.inner.current = id; };\nexport const check = () => mark(known.has(state.inner.current));',
      "choose (known)",
      ["choose", "check"],
    ],
    [
      "a parameter in an object that a variable holds",
      'let state = { current: "" };\nexport const choose = (id: string) => { state = { current: id }; };\nexport const check = () => mark(known.has(state.current));',
      "choose (known)",
      ["choose", "check"],
    ],
    [
      "a collection that a function fills",
      'const filled = new Set<string>();\nconst holder = { filled };\nlet current = "";\nexport const fill = () => { holder.filled.add("zebra-7"); };\nexport const choose = (id: string) => { current = id; };\nexport const check = () => mark(filled.has(current));',
      "choose (filled)",
      ["fill", "choose", "check"],
    ],
    [
      "a collection that a caller can fill",
      'const open = new Set<string>();\nlet current = "";\nexport { open };\nexport const choose = (id: string) => { current = id; };\nexport const check = () => mark(open.has(current));',
      "choose (open)",
      ["choose", "check"],
    ],
    [
      "an exported collection",
      'export const open = new Set<string>();\nlet current = "";\nexport const choose = (id: string) => { current = id; };\nexport const check = () => mark(open.has(current));',
      "choose (open)",
      ["choose", "check"],
    ],
    [
      "a collection that an imported `Set` fills",
      'import { Set } from "./lib.ts";\nconst own: ReadonlySet<string> = new Set();\nlet current = "";\nexport const choose = (id: string) => { current = id; };\nexport const check = () => mark(own.has(current));',
      "choose (own)",
      ["choose", "check"],
    ],
    [
      "a collection that the program's own `Set` fills",
      'const own: ReadonlySet<string> = new Set();\nlet current = "";\nexport const choose = (id: string) => { current = id; };\nexport const check = () => mark(own.has(current));',
      "choose (own)",
      ["choose", "check"],
      OWN_SET,
    ],
  ])("follows %s", async (_title, source, names, calls, start?: string) => {
    expect(getLines(source, start)).toEqual([getLine(names)]);
    const written = writeProgram(`${source}\nexport const isOk = () => last === 0;`, start);
    const model = await import(pathToFileURL(written.fileName).href);
    model.open?.add("zebra-7");
    for (const call of calls) model[call]("zebra-7");
    expect(model.isOk()).toBe(false);
  });

  it.each([
    [
      "the result of a call",
      "const hash = (id: string) => `${id}!`;\nexport const read = (id: string) => mark(known.has(hash(id)));",
    ],
    ["a computed value", 'export const read = (id: string) => mark(known.has(id + "a"));'],
    [
      "a collection that the function makes",
      "export const read = (item: Item) => { const box = { ids: new Set<string>() }; mark(box.ids.has(item.id)); };",
    ],
    [
      "a parameter whose values are all tried",
      'export const read = (item: "a" | "b") => mark(isOther(item));',
    ],
    ["a parameter that it tries", "export const read = (id: string) => mark(isKnown(id));"],
    [
      "a function that it can't call",
      "export const read = (item: Item, tag: any) => mark(known.has(item.id) && tag);",
    ],
    [
      "a parameter that the function chooses from the state",
      "const open = new Set<string>();\nexport const add = (id: string) => { open.add(id); };\nexport const close = (id: string) => { if (!open.has(id)) return; mark(isOther(id)); };",
    ],
    [
      "a stored parameter that nothing looks up",
      'let current = "";\nexport const check = () => mark(known.has("a") && current === "a");\nexport const choose = (id: string) => { current = id; };',
    ],
    [
      "a parameter that is stored in another property",
      'const state = { current: "", other: "" };\nexport const check = () => mark(known.has(state.current));\nexport const choose = (id: string) => { state.other = id; };',
    ],
    [
      "a stored parameter that is looked up in a collection that stays empty",
      'const empty = new Set<string>();\nlet current = "";\nexport const check = () => mark(empty.has(current) && empty.size === 0);\nexport const choose = (id: string) => { current = id; };',
    ],
    [
      "a stored parameter whose type lists the values of the collection",
      'const pair = new Set(["a", "b"]);\nlet current = "a";\nexport const check = () => mark(pair.has(current));\nexport const choose = (id: "a" | "b") => { current = id; };',
    ],
    [
      "a parameter that a constructor passes to `super`",
      "class Entry { isIn: boolean; constructor(id: string) { this.isIn = known.has(id); } }\nclass Last extends Entry { constructor(id: string) { super(id); } }\nexport const read = (id: string) => mark(new Last(id).isIn);",
    ],
    [
      "a class field that a method looks up",
      "class Entry { id: string; constructor(id: string) { this.id = id; } isIn() { return known.has(this.id); } }\nexport const read = (id: string) => mark(new Entry(id).isIn());",
    ],
    [
      "a constructor that looks up another argument",
      'class Entry { isIn: boolean; constructor(id: string, count: number) { this.isIn = known.has(id) && count > 0; } }\nexport const read = (count: number) => mark(new Entry("a", count).isIn);',
    ],
    [
      "a global",
      "interface Shown { show: () => string }\nexport const getShow = () => Array.prototype.toString;\nexport const read = (item: Shown) => mark(item.show !== Array.prototype.toString);",
    ],
    [
      "a value that isn't from a parameter",
      'const item = { id: "a" };\nexport const read = (id: string) => mark(known.has(item.id) && id === "a");',
    ],
  ])("gets no line for %s", (_title, source) => {
    expect(getLines(source)).toEqual([]);
  });

  it.each([
    [3, "read0 (known), read1 (known), and read2 (known)"],
    [5, "read0 (known), read1 (known), read2 (known), and 2 more"],
  ])("names at most three of %i functions", (count, names) => {
    const functions = Array.from(
      { length: count },
      (_value, index) => `export const read${index} = (item: Item) => mark(known.has(item.id));`,
    );
    expect(getLines(functions.join("\n"))).toEqual([getLine(names)]);
  });

  it("ends for functions that pass their parameters to each other", () => {
    expect(
      getLines(`const first = (item: Item): boolean => second({ id: item.id });
const second = (item: Item): boolean => known.has(item.id) || first({ ...item });
const same = other;
const other = same;
export const read = (item: Item) => mark(first(item) || same(item));`),
    ).toEqual([getLine("read (known)")]);
  });
});
