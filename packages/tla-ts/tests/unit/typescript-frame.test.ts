import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import ts from "@typescript/typescript6";
import { describe, expect, it } from "vite-plus/test";
import { frameModel } from "../../src/typescript/spec/frame";
import { getClassInstances, getInstanceText } from "../../src/typescript/spec/instances";

const isTypeChecker = (value: object) =>
  typeof Reflect.get(value, "getTypeAtLocation") === "function";

const reachesTypeChecker = (root: unknown) => {
  const seen = new Set<unknown>();
  const pending = [root];
  while (pending.length > 0) {
    const value = pending.pop();
    if (typeof value !== "object" || value === null || seen.has(value)) continue;
    seen.add(value);
    if (isTypeChecker(value)) return true;
    if (value instanceof Map) {
      for (const [key, entry] of value) pending.push(key, entry);
    }
    if (value instanceof Set) {
      for (const entry of value) pending.push(entry);
    }
    for (const key of Reflect.ownKeys(value)) pending.push(Reflect.get(value, key));
  }
  return false;
};

describe("frame a model without keeping its TypeScript program", () => {
  const source = `export class Box {
  constructor(readonly size: number) {}
}
export const open = (box: Box) => box.size;
`;

  it("reaches no type checker from a model that constructs a class", () => {
    const frame = frameModel(source, "/project/box.ts");
    if (frame.kind !== "framed") throw new Error("The test can't frame a class it can't build");
    expect(frame.constructors.size).toBe(1);
    expect(reachesTypeChecker(frame)).toBe(false);
  });
});

describe("name a constructed field by the domains of its arguments", () => {
  const source = `export class Box<T> {
  constructor(readonly value: T) {}
}
export const readFlag = (box: Box<boolean>) => box.value;
export const readBit = (box: Box<0 | 1>) => box.value;
export const readFlagAgain = (box: Box<boolean>) => box.value;
export const readBitAgain = (box: Box<0 | 1>) => box.value;
`;

  it("reuses the numbered field whose domains match, past a lower field with other domains", () => {
    const frame = frameModel(source, "/project/box.ts");
    if (frame.kind !== "framed") throw new Error("The test can't frame a class it can't build");
    const fields = frame.text
      .split("\n")
      .flatMap((line) => /^(\w+) == .*\[constructed \|-> \[(\w+) \|->/.exec(line)?.slice(1) ?? []);
    expect([...frame.constructors.keys()]).toEqual(["new_Box", "new_Box_1"]);
    expect(fields).toEqual([
      "readFlag",
      "new_Box",
      "readBit",
      "new_Box_1",
      "readFlagAgain",
      "new_Box",
      "readBitAgain",
      "new_Box_1",
    ]);
  });

  it.each([
    [
      "that differs only in the names it binds",
      "constructor(readonly value: T)",
      ["boolean", "unknown", "unknown"],
      ["new_Box", "new_Box_1"],
    ],
    [
      "with a record field that has the name of a variable it binds",
      "constructor(readonly value: Record<string, T>)",
      ["boolean", "boolean"],
      ["new_Box", "new_Box_1"],
    ],
    [
      "with a string that has the name of a variable it binds",
      "constructor(readonly value: T)",
      ["boolean", '{ name: "index"; value: unknown }', '{ name: "index"; value: unknown }'],
      ["new_Box", "new_Box_1"],
    ],
    [
      "of arrays, whose lengths it bounds by a variable",
      "constructor(readonly value: T)",
      ["number[]", "number[]", "boolean[]"],
      ["new_Box", "new_Box_1"],
    ],
    [
      "with a record field that has the numbered name of a variable it binds",
      "constructor(readonly value: T)",
      ["unknown", "{ index_1: unknown }", "{ index_1: unknown }"],
      ["new_Box", "new_Box_1", "new_Box_2"],
    ],
    [
      "with a record field that has the name of a variable that another argument binds",
      "constructor(readonly value: T, readonly other: { index: boolean })",
      ["unknown", "unknown"],
      ["new_Box", "new_Box_1"],
    ],
    [
      "with a string that holds the marks around the number of a variable",
      "constructor(readonly value: T)",
      ['"\\u00021\\u0002"', '"\\u00022\\u0002"'],
      ["new_Box", "new_Box_1"],
    ],
  ])("names a field for a domain %s", (_title, member, types, fields) => {
    const uses = types.map(
      (type, index) => `export const read${index} = (box: Box<${type}>) => box.value;`,
    );
    const frame = frameModel(
      `export class Box<T> { ${member} {} }\n${uses.join("\n")}\n`,
      "/project/box.ts",
    );
    if (frame.kind !== "framed") throw new Error("The test can't frame a class it can't build");
    expect([...frame.constructors.keys()]).toEqual(fields);
  });
});

describe("number the variables that a parameter's values bind", () => {
  it("counts the values tried for a smaller set, but none for a parameter left out", () => {
    const frame = frameModel(
      `export class Box<T> {
  constructor(readonly items: readonly T[], readonly next?: Box<T>) {}
}
export class Lock {
  constructor(readonly flags: readonly boolean[], readonly owner: symbol) {}
}
export const open = <T>(box: Box<T>, other: Box<T>, spare: readonly T[], lock?: Lock) => [box, other, spare, lock];
export const count = (flags: readonly boolean[]) => flags.length;
`,
      "/project/box.ts",
    );
    if (frame.kind !== "framed") throw new Error("The test can't frame a class it can't build");
    expect(
      frame.text
        .split("\n")
        .filter((line) => /^(open|count) == /.test(line))
        .map((line) => [...line.matchAll(/(\w+_\d+) \\in/g)].map((match) => match[1])),
    ).toEqual([["argument_6", "length_25", "argument_7", "length_27", "length_28"], ["length_29"]]);
  });

  it("keeps the number of a field if a property has the name of a variable", () => {
    const frame = frameModel(
      `export interface Crate {
  readonly count: number;
  close(): string;
}
export interface Shelf {
  readonly crate: Crate;
}
export const pack = (options: { readonly length_4: boolean; readonly items: readonly number[] }): Crate => ({ count: options.items.length, close: () => "crate" });
export const count = (first: Shelf, second: Shelf) => first.crate.count + second.crate.count;
`,
      "/project/crate.ts",
    );
    if (frame.kind !== "framed") throw new Error("The test can't frame a class it can't build");
    const line =
      frame.text.split("\n").find((candidate) => candidate.startsWith("count == ")) ?? "";
    expect([...line.matchAll(/constructed \|-> \[(\w+)/g)].map((match) => match[1])).toEqual([
      "pack_3",
      "pack_3",
    ]);
  });

  const frameBoxes = (declaration: string) => {
    const directory = mkdtempSync(join(tmpdir(), "tla-ts-frame-"));
    writeFileSync(
      join(directory, "box.ts"),
      'export interface Box {\n  readonly size: number;\n  open(): string;\n}\nexport const makeSmall = (): Box => ({ size: 1, open: () => "small" });\n',
    );
    writeFileSync(
      join(directory, "large.ts"),
      'import type { Box } from "./box.ts";\nexport const makeLarge = (): Box => ({ size: 9, open: () => "large" });\n',
    );
    const frame = frameModel(
      `import { makeSmall, type Box } from "./box.ts";
import { makeLarge } from "./large.ts";
export const getTotal = () => makeSmall().size + makeLarge().size;
${declaration}
`,
      join(directory, "price.ts"),
    );
    rmSync(directory, { recursive: true });
    return frame;
  };

  it("names every variable once in the values that factories of two modules make", () => {
    const frame = frameBoxes(
      "export const count = (rows: readonly (readonly Box[])[]) => rows.length;",
    );
    if (frame.kind !== "framed") throw new Error("The test can't frame a class it can't build");
    const line =
      frame.text.split("\n").find((candidate) => candidate.startsWith("count == ")) ?? "";
    expect(line).toContain("makeLarge");
    const names = [...line.matchAll(/(\w+) \\in \d/g)].map((match) => match[1]);
    expect(names).toHaveLength(2);
    expect(new Set(names).size).toBe(2);
  });

  it("names the factories of two modules in the note on a type parameter", () => {
    const note = frameBoxes(
      "export const count = <Rows extends readonly Box[]>(rows: Rows) => rows.length;",
    ).notes?.find((candidate) => candidate.startsWith("tla-ts calls count "));
    expect(note).toContain("[makeSmall |->");
    expect(note).toContain("[makeLarge |->");
  });
});

describe("call no function that tells a missing optional argument from undefined", () => {
  const getSource = (parameter: string) => `let missed = false;
export function submit(${parameter}) {
  if (arguments.length === 0) missed = true;
}
export const safe = () => !missed;
`;

  it.each(["value?: boolean", "value = false"])(
    "notes a function that reads arguments and takes %s",
    (parameter) => {
      expect(frameModel(getSource(parameter), "/project/optional.ts").notes).toContain(
        "tla-ts calls no submit: it reads arguments, and tla-ts can't leave value out of a call, which arguments tells from a call that passes undefined",
      );
    },
  );

  it("calls a function that reads arguments and takes no optional parameter", () => {
    expect(frameModel(getSource("value: boolean"), "/project/optional.ts").notes).toEqual([]);
  });
});

describe("note a returned function that keeps state, which no call reaches", () => {
  const getNotes = (source: string) => frameModel(source, "/project/factory.ts").notes;
  const note = "tla-ts calls create, but not the function it returns";

  it.each([
    ["a counter", "() => {\n  let count = 0;\n  return () => ++count;\n}"],
    ["a parameter that it changes", "(isOn: boolean) => () => { isOn = !isOn; return isOn; }"],
    [
      "a Map that a helper fills",
      "() => {\n  const seen = new Map<number, number>();\n  const store = (key: number) => seen.set(key, 1);\n  const read = (key: number) => { store(key); return seen.size; };\n  return read;\n}",
    ],
    [
      "a function declaration that changes an object",
      "() => {\n  const state = { count: 0 };\n  return next;\n  function next() { state.count += 1; return state.count; }\n}",
    ],
    [
      "a function that a promise gives",
      "async () => {\n  let isDone = false;\n  return () => { isDone = true; };\n}",
    ],
  ])("notes %s", (_title, factory) => {
    expect(getNotes(`export const create = ${factory};`)).toEqual([note]);
  });

  it.each([
    [
      "a curried helper",
      "export const create = (left: boolean) => (right: boolean) => left && right;",
    ],
    [
      "a function that changes only its own variables",
      "export const create = () => (count: 0 | 1) => {\n  let total = 0;\n  const add = () => { total += count; };\n  add();\n  return total;\n};",
    ],
    [
      "a function that the file calls",
      "const create = () => {\n  let count = 0;\n  return () => ++count;\n};\nconst next = create();\nexport const isPositive = () => next() > 0;\nexport { create };",
    ],
  ])("notes nothing for %s", (_title, source) => {
    expect(getNotes(source)).toEqual([]);
  });

  it("names the function and the methods beside it in one note", () => {
    expect(
      getNotes(
        "export const create = () => {\n  let count = 0;\n  const next = () => ++count;\n  next.reset = () => { count = 0; };\n  return next;\n};",
      ),
    ).toEqual([
      "tla-ts calls create, but not the function it returns or the methods of what it returns: reset",
    ]);
  });
});

describe("note a collection whose values no call tries", () => {
  const getNotes = (source: string) => frameModel(source, "/project/tested.ts").notes;

  it.each([
    [
      "a WeakMap",
      `const known = new WeakMap<object, number>();
export const bump = (id: { count: number }) => { if (known.has(id)) id.count = 1; };`,
      "it tries only the ones that are exported or that an export returns as they are",
    ],
    [
      "a WeakMap that the function gets a value from",
      `const known = new WeakMap<object, number>();
export const bump = (id: { count: number }) => { if (known.get(id) === 2) id.count = 1; };`,
      "it tries only the ones that are exported or that an export returns as they are",
    ],
    [
      "a WeakSet",
      `const known = new WeakSet<object>();
export const bump = (id: { count: number }) => { if (known.has(id)) id.count = 1; };`,
      "it tries only the ones that are exported or that an export returns as they are",
    ],
    [
      "a Set that the function makes",
      `export const bump = (id: string) => { const known = new Set(["x7"]); return known.has(id); };`,
      "only the function can read it",
    ],
    [
      "a Map that the function makes and gets a value from",
      `export const bump = (id: string) => { const known = new Map([["x7", 1]]); return known.get(id); };`,
      "only the function can read it",
    ],
    [
      "a WeakSet that the function deletes from",
      `const known = new WeakSet<object>();
export const bump = (id: { count: number }) => { known.delete(id); };`,
      "it tries only the ones that are exported or that an export returns as they are",
    ],
    [
      "a Set that holds other types",
      `const known = new Set<string | number>(["x7", 7]);
export const bump = (id: string) => known.has(id);`,
      "it can hold values that id can't take",
    ],
  ])("notes %s", (_title, source, reason) => {
    expect(getNotes(source)).toContain(
      `tla-ts doesn't call bump with the values that known holds as id: ${reason}`,
    );
  });

  it.each([
    ["a Set", 'new Set(["x7"])', "has"],
    ["a Map", 'new Map([["x7", 1]])', "has"],
    ["an array", '["x7"]', "includes"],
    ["a string", '"x7"', "includes"],
  ])("notes nothing for %s", (_title, known, method) => {
    expect(
      getNotes(`const known = ${known};\nexport const bump = (id: string) => known.${method}(id);`),
    ).toEqual([]);
  });
});

describe("note the methods of a returned object, which no call reaches", () => {
  const getFrame = (source: string) => {
    const frame = frameModel(source, "/project/factory.ts");
    if (frame.kind !== "framed") throw new Error("The test can't frame a class it can't build");
    return frame;
  };
  const counter = `() => {
  let count = 0;
  return { add() { count += 1; }, read: () => count, label: "count" };
};`;

  it.each([
    ["an object", `export const create = ${counter}`, "add, read"],
    [
      "an object that a promise gives",
      "export const create = async () => ({ send() {} });",
      "send",
    ],
    [
      "an instance of a class that the file doesn't export",
      "class Counter {\n  count = 0;\n  add() { this.count += 1; }\n  private reset() {}\n}\nexport const create = () => new Counter();",
      "add",
    ],
    [
      "an object that a helper makes",
      "const make = () => ({ add() {} });\nexport const create = () => make();",
      "add",
    ],
  ])("notes %s", (_title, source, methods) => {
    const frame = getFrame(source);
    expect(frame.notes).toEqual([
      `tla-ts calls create, but not the methods of what it returns: ${methods}`,
    ]);
  });

  it.each([
    ["a record with no functions", "export const create = () => ({ x: 0, y: 0 });"],
    ["an array and a Map", "export const create = () => [new Map([[1, 2]])];"],
    [
      "an object that the file's own model calls",
      `export const create = ${counter}
const counter = create();
export const add = () => { if (counter.read() < 2) counter.add(); };`,
    ],
    [
      "an object that another export calls",
      `export const create = ${counter}
export const run = () => { const counter = create(); counter.add(); return counter.read(); };`,
    ],
  ])("notes nothing for %s", (_title, source) => {
    const frame = getFrame(source);
    expect(frame.notes).toEqual([]);
  });

  it("notes a factory that only another factory calls", () => {
    const frame = getFrame(
      `export const create = ${counter}\nexport const pair = () => ({ first: create(), read() { return 1; } });`,
    );
    expect(frame.notes).toEqual([
      "tla-ts calls create, but not the methods of what it returns: add, read",
      "tla-ts calls pair, but not the methods of what it returns: read",
    ]);
  });

  it("notes a factory beside a model with state, which the check explores", () => {
    const frame = getFrame(
      "let total = 0;\nexport const add = () => { if (total < 2) total += 1; };\nexport const create = () => ({ read: () => total });",
    );
    expect(frame.notes).toEqual([
      "tla-ts calls create, but not the methods of what it returns: read",
    ]);
  });
});

describe("choose the arguments of an exported class's constructor", () => {
  const frameClass = (parameters: string) => {
    const path = "/project/form.ts";
    const source = `export class Form {\n  constructor(${parameters}) {}\n  size() { return 1; }\n}\n`;
    const instances = getClassInstances(
      ts.createSourceFile(path, source, ts.ScriptTarget.Latest, true),
    );
    return frameModel(`${source}${getInstanceText(instances, { isTyped: true })}`, path, {
      instances,
    });
  };

  it.each([
    ["arrays up to length 3", "first: number[], second: unknown"],
    ["arrays up to length 1", "first: number[], second: number[], third: unknown"],
  ])("tries %s, as for a function with the same parameters", (arrays, parameters) => {
    const unknowns = 'unknown := undefined, null, 0, "", true, {}, []';
    const frame = frameClass(parameters);
    if (frame.kind !== "framed") throw new Error("The test can't frame a class it can't build");
    expect(frame.notes).toEqual([`tla-ts calls new Form with ${arrays}; ${unknowns}`]);
    expect(
      frameModel(`export const make = (${parameters}) => 1;\n`, "/project/make.ts"),
    ).toMatchObject({
      notes: [`tla-ts calls make with ${unknowns}; ${arrays}`],
    });
  });

  it("skips a class as it skips a function whose parameters have no smaller set of values", () => {
    const parameters = ["first", "second", "third", "fourth", "fifth"]
      .map((name) => `${name}: unknown`)
      .join(", ");
    const lists =
      'make 16,807 argument lists with unknown := undefined, null, 0, "", true, {}, [], more than the 10,000 it calls with values in place of a type';
    const frame = frameClass(parameters);
    expect(frame.kind === "unbuilt" && [...frame.unbuilt]).toEqual([
      ["Form", `the parameters of new Form ${lists}`],
    ]);
    expect(
      frameModel(`export const make = (${parameters}) => 1;\n`, "/project/make.ts"),
    ).toMatchObject({ notes: [`tla-ts calls no make: its parameters ${lists}`] });
  });

  it("builds no class whose arrays make more lists than TLC can list", () => {
    const frame = frameClass("first: number[], second: number[], third: number[]");
    expect(frame.kind === "unbuilt" && [...frame.unbuilt]).toEqual([
      [
        "Form",
        "the parameters of new Form make 64,000,000 argument lists, more than the 1,000,000 it lists",
      ],
    ]);
  });
});
