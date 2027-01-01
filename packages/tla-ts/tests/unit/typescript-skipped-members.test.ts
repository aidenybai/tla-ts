import ts from "@typescript/typescript6";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vite-plus/test";
import { frameModel } from "../../src/typescript/spec/frame";
import { getClassInstances, getInstanceText } from "../../src/typescript/spec/instances";

const LIBRARY = `export class Form { read(): number { return 1; } }
export interface Store { drop(): void }
export const createStore = (): Store => ({ drop: () => {} });
`;

const getNotes = (source: string) => {
  const directory = mkdtempSync(join(tmpdir(), "tla-ts-skipped-"));
  const path = join(directory, "entry.ts");
  writeFileSync(join(directory, "form.ts"), LIBRARY);
  writeFileSync(path, source);
  const instances = getClassInstances(
    ts.createSourceFile(path, source, ts.ScriptTarget.Latest, true),
  );
  try {
    const frame = frameModel(`${source}${getInstanceText(instances, { isTyped: true })}`, path, {
      instances,
    });
    if (frame.kind !== "framed") throw new Error("The test can't frame a class it can't build");
    return frame.notes;
  } finally {
    rmSync(directory, { recursive: true });
  }
};

describe("name the members of an exported class that no check calls", () => {
  it.each([
    [
      "the setter beside a getter that it calls",
      "get value() { return 1; } set value(next) {}",
      "set value",
    ],
    ["a static setter", "static set value(next: number) {}", "static set value"],
    [
      "a function that the constructor assigns",
      "read: () => number; constructor() { this.read = () => 1; }",
      "read",
    ],
    ["a symbol method", "[Symbol.dispose]() {}", "[Symbol.dispose]"],
    [
      "three kinds at once",
      "set value(next: number) {} static set most(next: number) {} [Symbol.iterator]() { return [1].values(); }",
      "set value, [Symbol.iterator], or static set most",
    ],
  ])("names %s", (_title, member, members) => {
    expect(getNotes(`export class Form { size() { return 1; } ${member} }`)).toEqual([
      `tla-ts calls no ${members} of Form`,
    ]);
  });

  it.each([
    ["Map", "extends Map<string, number> {}", "Map"],
    ["Array", "extends Array<number> {}", "Array"],
    ["a class whose types are missing", "extends Emitter {}", "Emitter"],
  ])("says that it calls nothing that a class inherits from %s", (_title, base, owner) => {
    expect(
      getNotes(
        `import { Emitter } from "emitter";\nexport class Form ${base}\nexport const size = () => 1;`,
      ),
    ).toEqual([`tla-ts calls no method that Form inherits from ${owner}`]);
  });

  it("says why it calls only the static methods of a class that it can't build", () => {
    expect(
      getNotes(
        "export class Form { private constructor() {} read() { return 1; } static size() { return 1; } }",
      ),
    ).toEqual(["tla-ts calls no read of Form: its constructor is private"]);
  });

  it.each([
    [
      "has a private constructor",
      "export class Form { private constructor() {} read() { return 1; } }",
      "its constructor is private",
    ],
    ["is abstract", "export abstract class Form { read() { return 1; } }", "it's abstract"],
    [
      "is a class expression",
      "export const Form = class { read() { return 1; } };",
      "it's a class expression",
    ],
    ["another file declares", 'export { Form } from "./form";', "another file declares it"],
    [
      "a star export brings in",
      'export * from "./form";\nexport const createStore = () => 1;',
      "another file declares it",
    ],
  ])("says why it calls nothing of a class that %s", (_title, source, reason) => {
    expect(getNotes(`${source}\nexport const size = () => 1;`)).toEqual([
      `tla-ts calls no read of Form: ${reason}`,
    ]);
  });

  it("names nothing of a class whose public methods it calls", () => {
    expect(
      getNotes(
        "export class Form { limit = 1; onChange?: () => void; constructor(readonly close?: () => void) {} read() { return this.count(); } private count() { return 1; } #size() { return 1; } }",
      ).filter((note) => note.includes(" of Form")),
    ).toEqual([]);
  });

  it("names nothing that a class inherits from Node's own classes", () => {
    expect(
      getNotes(
        'export class Failure extends Error { constructor() { super("no"); } read() { return this.message; } }',
      ),
    ).toEqual([]);
  });
});

describe("name the functions of an exported value that no check calls", () => {
  it.each([
    [
      "an object",
      "{ read: () => 1, drop() {}, get value() { return 1; }, size: 1 }",
      "read, drop, or get value of api",
    ],
    ["an instance", "new Form()", "read of api"],
    ["a frozen object", "Object.freeze({ read: () => 1 })", "read of api"],
    ["an array", "[() => 1]", "function in api"],
    ["a Map", 'new Map([["read", () => 1]])', "function in api"],
    ["a value known by its interface", "createStore()", "method of api"],
  ])("names those of %s", (_title, value, functions) => {
    expect(
      getNotes(
        `import { createStore, Form } from "./form";\nexport const api = ${value};\nexport const size = () => (createStore === undefined ? Form.length : 1);`,
      ),
    ).toEqual([`tla-ts calls no ${functions}`]);
  });

  it("names a value whose type is written beside a call by its interface", () => {
    expect(
      getNotes(
        "interface Store { read(): number }\nconst keep = <Kept>(kept: Kept) => kept;\nexport const store: Store = keep({ read: () => 1 });\nexport const size = () => 1;",
      ),
    ).toEqual(["tla-ts calls no method of store"]);
  });

  it("names those of a function", () => {
    expect(getNotes("export const read = () => 1;\nread.deep = () => 2;")).toEqual([
      "tla-ts calls no deep of read",
    ]);
  });

  it("names those of a default export", () => {
    expect(getNotes("export const size = () => 1;\nexport default { read: () => 1 };")).toEqual([
      "tla-ts calls no read of default",
    ]);
  });

  it("names nothing of an object that holds the file's other exports", () => {
    expect(
      getNotes(
        "export const read = () => 1;\nexport const api = { read, look: read };\nexport const steps = [read];\nexport const limits = { most: 3 };",
      ),
    ).toEqual([]);
  });

  it("names a value once that two exports share", () => {
    expect(
      getNotes(
        "const api = { read: () => 1 };\nexport { api, api as other };\nexport const size = () => 1;",
      ),
    ).toEqual(["tla-ts calls no read of api"]);
  });

  it("names more than ten objects on one line", () => {
    const names = Array.from({ length: 11 }, (_value, index) => `api${index}`);
    expect(
      getNotes(
        `${names.map((name) => `export const ${name} = { read: () => 1 };`).join("\n")}\nexport const size = () => 1;`,
      ),
    ).toEqual([
      `tla-ts calls none of these members of 11 exports: ${names.map((name) => `${name} (read)`).join(", ")}`,
    ]);
  });

  it("counts more than ten values known by their interface", () => {
    const names = Array.from({ length: 11 }, (_value, index) => `store${index}`);
    expect(
      getNotes(
        `import { createStore } from "./form";\n${names.map((name) => `export const ${name} = createStore();`).join("\n")}\nexport const size = () => 1;`,
      ),
    ).toEqual(["tla-ts calls no method of 11 exported values, such as store0, store1, and store2"]);
  });
});
