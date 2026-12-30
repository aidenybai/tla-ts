import ts from "@typescript/typescript6";
import { describe, expect, it } from "vite-plus/test";
import { join } from "node:path";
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

describe("keep nothing of the values listed for a function that it then doesn't call", () => {
  const box = `export class Box<T> {
  constructor(readonly value: T) {}
}
type Labels = (string | number)[] | undefined;
`;
  const getFields = (text: string) =>
    text
      .split("\n")
      .flatMap((line) => /^(\w+) == .*?\[constructed \|-> \[(\w+) \|->/.exec(line)?.slice(1) ?? []);

  it("numbers the constructors and the type terms of the other functions without it", () => {
    const frame = frameModel(
      `${box}interface Options { labels: Labels; isShown: (value: unknown) => value is { a: 1 } }
export const compare = (left: Box<Labels>, right: Box<Labels>, base: Box<Labels>, options: Options) => 0;
export const readBit = (box: Box<0 | 1>) => box.value;
export const readLabels = (box: Box<Labels>) => box.value;
`,
      "/project/box.ts",
    );
    if (frame.kind !== "framed") throw new Error("The test can't frame a class it can't build");
    expect(getFields(frame.text)).toEqual(["readBit", "new_Box", "readLabels", "new_Box_1"]);
    expect([...frame.constructors.keys()]).toEqual(["new_Box", "new_Box_1"]);
    expect(frame.text).not.toContain("TypeTerm");
  });

  it("searches again for the values of a constructor that it calls without an optional parameter", () => {
    const frame = frameModel(
      `${box}export class Shelf {
  constructor(readonly box: Box<Labels>, readonly sizes?: [number, number, number, number, number]) {}
}
export const compare = (left: Shelf, right: Shelf, base: Shelf) => 0;
export const readBit = (box: Box<0 | 1>) => box.value;
export const readShelf = (shelf: Shelf) => shelf.box.value;
`,
      "/project/shelf.ts",
    );
    if (frame.kind !== "framed") throw new Error("The test can't frame a class it can't build");
    expect(getFields(frame.text)).toEqual(["readBit", "new_Box", "readShelf", "new_Shelf"]);
    expect([...frame.constructors.keys()]).toEqual(["new_Box", "new_Box_1", "new_Shelf"]);
  });

  it("numbers the listed values of the other functions' types without it", () => {
    const frame = frameModel(
      `interface Crate<out A> { readonly held: A; open(): A }
interface Box<out A> { readonly value: A; read(): A }
interface Options<A> { labels: (string | number)[] | undefined; crate: Crate<A> }
export const makeCrate = (): Crate<number> => ({ held: 9, open: () => 9 });
export const makeBox = (): Box<number> => ({ value: 9, read: () => 9 });
export const compare = <A extends string | number>(left: Options<A>, right: Options<A>) => 0;
export const decode = <A extends string | number>(item: Box<A>) => item.value;
`,
      "/project/box.ts",
    );
    if (frame.kind !== "framed") throw new Error("The test can't frame a type that it lists");
    expect(frame.notes.join("\n")).toContain("tla-ts calls no compare: ");
    expect(frame.text).toContain("[listed |-> [type0 |-> ");
    expect(frame.text).not.toContain("[listed |-> [type1 |-> ");
  });

  it("says nothing about a type that only its values read", () => {
    const getNotes = (label: string) =>
      frameModel(
        `type Rows<T> = readonly Rows<T[]>[];
interface Options { label: ${label}; isRows: (value: unknown) => value is Rows<number> }
export const compare = (options: Options) => 0;
`,
        "/project/rows.ts",
      ).notes?.join("\n");
    expect(getNotes("{ a: 1 }")).toContain("levels deep");
    const notes = getNotes("bigint | { a: 1 }");
    expect(notes).toContain("tla-ts calls no compare: ");
    expect(notes).not.toContain("levels deep");
  });

  it("names no constructor as left out that a later pass calls", () => {
    const notes = frameModel(
      `interface Wrapped<Value> { readonly value: Value; isWrapped(): boolean }
interface Part { readonly a: string; name(): string }
interface Box { readonly kind: string; open(): string }
const wrap = <Value>(value: Value): Wrapped<Value> => ({ value, isWrapped: () => true });
export const run = <Value>(wrapped: Wrapped<Value>): Value => wrapped.value;
export const makePart = (text: "a"): Wrapped<Part> => wrap({ a: text, name: () => text });
export const fromPart = (part: { a: 1 } | Part): Box => ({ kind: String(part.a), open: () => "box" });
export const read = (box: Box): number => box.kind.length;
`,
      "/project/box.ts",
    ).notes?.join("\n");
    expect(notes).toContain("Box := fromPart(part)");
    expect(notes).not.toContain("without fromPart");
  });
});

describe("choose a component's props from the largest sample", () => {
  it("leaves out the same prop after a function that needs a smaller sample", () => {
    const parameters = ["a", "b", "c", "d", "e", "f", "g", "h", "i"];
    const frame = frameModel(
      `type Digit = 0 | 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9;
interface Page { rows: { tens: Digit; ones: Digit }[]; title?: "a" }
export const count = <Value,>(${parameters.map((name) => `${name}: Value`).join(", ")}) => 0;
export const Sheet = ({ page }: { page?: Page }) => <p>{page?.title}</p>;
`,
      join(import.meta.dirname, "../fixtures/typescript/react/components/sheet.tsx"),
      { react: { isReactJsx: true, isMountable: true } },
    );
    expect(frame.notes).toContain("tla-ts calls count with Value := {0, 1}");
    expect(frame.notes).toContain(
      "tla-ts renders Sheet without its prop page: its prop page is Page | undefined, whose values tla-ts can't list",
    );
  });

  it("names the sample of a prop that it lists only a second time", () => {
    const frame = frameModel(
      `export const Sheet = ({ part }: { part: bigint | { a: string } }) => <p>{String(part)}</p>;\n`,
      join(import.meta.dirname, "../fixtures/typescript/react/components/sheet.tsx"),
      { react: { isReactJsx: true, isMountable: true } },
    );
    expect(frame.notes?.map((note) => note.replaceAll(/integer_\d+/g, "integer"))).toContain(
      String.raw`tla-ts renders Sheet with its prop part only from ({[bigint |-> integer] : integer \in -3..3}) \cup ([a : ({"", "a", "b"})]), a sample of the values of bigint | { a: string; }`,
    );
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

describe("number the values of a type as if no union before it were marked", () => {
  it.each([
    ["a function without a call", '["a"] | { 1: "a" }', ", other: symbol", ["value", "value_1"]],
    ["a function with a call", '["a"] | { 1: "a" }', "", ["value", "value_1"]],
    [
      "a union that it lists only a second time",
      '["a", string | number] | { 1: "a" }',
      ", other: symbol",
      ["value_2", "value_3"],
    ],
  ])("after %s", (_label, union, parameters, names) => {
    const frame = frameModel(
      `export const skip = (value: ${union}${parameters}) => 0;
export const keep = <Kept extends string | number>(kept: Kept) => 0;
`,
      "/project/keep.ts",
    );
    if (frame.kind !== "framed") throw new Error("The test can't frame a function it can't call");
    const note = frame.notes.find((line) => line.startsWith("tla-ts calls keep"));
    expect(note?.match(/value\w*(?= \\in)/g)).toEqual(names);
  });
});

describe("choose the start values of a variable without an initializer", () => {
  it.each([
    ["on at most 10,000 values of a union that TLC compares", "", []],
    [
      "at undefined where such a union has more values",
      " fourth: Digit;",
      [
        "tla-ts starts entry at undefined, as Node does: { first: Digit; second: Digit; third: Digit; fourth: Digit; item: Item; } isn't finite: it has 80,000 values, more than the 10,000 that tla-ts lists for a union of mixed values inside another union",
      ],
    ],
  ])("starts it %s", (_label, field, notes) => {
    const frame = frameModel(
      `type Digit = 0 | 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9;
type Item = bigint | { a: 1 };
let entry: { first: Digit; second: Digit; third: Digit;${field} item: Item };
export const clear = () => { entry.first = 0; };
`,
      "/project/entry.ts",
    );
    expect(frame.kind === "framed" && frame.notes).toEqual(notes);
  });
});

describe("choose the arguments of an exported class's constructor", () => {
  const frameClass = (parameters: string) => {
    const path = "/project/form.ts";
    const source = `export class Form {\n  constructor(${parameters}) {}\n  size() { return 1; }\n}\n`;
    const instances = getClassInstances(
      ts.createSourceFile(path, source, ts.ScriptTarget.Latest, true),
    );
    return frameModel(`${source}${getInstanceText(instances, true)}`, path, { instances });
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

  const mixed = "(string | number)[] | undefined";
  const mixes = `${mixed} mixes values that TLC can't compare, such as a string and a number`;

  it.each([
    ["every parameter", `first: ${mixed}, second: ${mixed}, third: ${mixed}`, []],
    [
      "the required parameters",
      `first: number, second?: ${mixed}`,
      [`tla-ts calls new Form without second: ${mixes}`],
    ],
  ])("passes %s where unions hold values that TLC can't compare", (_value, parameters, notes) => {
    const frame = frameClass(parameters);
    expect(frame.kind === "framed" && frame.notes).toEqual(notes);
  });

  it("skips a class as it skips a function whose unions make too many argument lists", () => {
    const parameters = ["first", "second", "third", "fourth"]
      .map((name) => `${name}: ${mixed}`)
      .join(", ");
    const frame = frameClass(parameters);
    expect(frame.kind === "unbuilt" && [...frame.unbuilt]).toEqual([
      ["Form", `tla-ts can't choose every value of the parameter first of new Form: ${mixes}`],
    ]);
    expect(
      frameModel(`export const make = (${parameters}) => 1;\n`, "/project/make.ts"),
    ).toMatchObject({
      notes: [`tla-ts calls no make: its parameter first takes values it can't list: ${mixes}`],
    });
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
