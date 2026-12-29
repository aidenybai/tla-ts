import ts from "@typescript/typescript6";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vite-plus/test";
import { getExportLines } from "../../src/typescript/spec/export-lines";
import { frameModel } from "../../src/typescript/spec/frame";
import { getClassInstances, getInstanceText } from "../../src/typescript/spec/instances";

const LIBRARY = `declare const EffectTypeId: unique symbol;
export interface Effect<A> { readonly "~effect/Effect": A }
export interface OldEffect<A> { readonly [EffectTypeId]: A }
export declare const sync: <A>(run: () => A) => Effect<A>;
export declare const syncOld: <A>(run: () => A) => OldEffect<A>;
export declare const fn: <A>(run: (count: 1 | 2) => A) => (count: 1 | 2) => Effect<A>;
export declare const debounce: <Args extends unknown[]>(run: (...args: Args) => void) => (...args: Args) => void;
export declare const same: <Run>(run: Run) => Run;
export declare const store: { limit: number };
export interface Tagged extends Effect<number> { readonly _tag: "Success" | "SoldOut" }
export interface Failed extends Effect<never>, Error {}
export interface ServiceKey extends Effect<number> { readonly "~effect/Context/Service": unknown }
export declare const succeed: () => Tagged;
export declare const fail: () => Failed;
export declare const service: () => ServiceKey;
export declare const runSync: <A>(effect: Effect<A>) => A;
export declare const gen: <A>(run: () => Generator<unknown, A>) => Effect<A>;
export declare const layer: (effect: Effect<unknown>) => { readonly "~effect/Layer": unknown };
export declare const readAny: (run?: unknown) => any;
export declare class Queue { constructor(options?: unknown); push(count: number): void; on(name: string, run: () => void): this; }
`;

const IMPORTS = `import { debounce, fail, fn, gen, layer, Queue, readAny, runSync, same, service, store, succeed, sync, syncOld } from "./library";
export const size = () => 1;
`;

const getLines = (source: string) => {
  const directory = mkdtempSync(join(tmpdir(), "tla-ts-skipped-"));
  const path = join(directory, "entry.ts");
  writeFileSync(join(directory, "library.d.ts"), LIBRARY);
  writeFileSync(path, IMPORTS + source);
  try {
    const instances = getClassInstances(
      ts.createSourceFile(path, IMPORTS + source, ts.ScriptTarget.Latest, true),
    );
    const frame = frameModel(`${IMPORTS}${source}${getInstanceText(instances, true)}`, path, {
      instances,
    });
    if (frame.kind !== "framed" || frame.exportCounts === undefined) {
      throw new Error("The test can't frame a file without exports");
    }
    return [...frame.notes, getExportLines(frame.exportCounts, "entry.ts").skipped];
  } finally {
    rmSync(directory, { recursive: true });
  }
};

const getSummary = (counted: string) =>
  `tla-ts checks 1 of the ${counted} that entry.ts exports: the lines above say why it calls none of the others`;

const NO_CODE = "tla-ts doesn't see its code, and its export declares no type";

const NAMES = Array.from({ length: 11 }, (_value, index) => `reserve${index}`);

const exportAll = (initializer: string) =>
  NAMES.map((name) => `export const ${name} = ${initializer};`).join("\n");

describe("name the exports that tla-ts neither calls nor runs", () => {
  it.each([
    ["an Effect", "export const reserve = sync(() => 1);", "reserve"],
    ["an Effect of version 3", "export const reserve = syncOld(() => 1);", "reserve"],
    [
      "an Effect that may be missing",
      "export const reserve = size() > 1 ? sync(size) : undefined;",
      "reserve",
    ],
    [
      "an Effect by its exported name",
      "const reserve = sync(() => 1);\nexport { reserve as book };",
      "book",
    ],
    ["a default Effect", "export default sync(() => 1);", "default"],
  ])("says that it doesn't run %s", (_title, source, name) => {
    expect(getLines(source)).toEqual([
      `tla-ts runs no ${name}: it is an Effect`,
      getSummary("2 functions and Effects"),
    ]);
  });

  it.each([
    [
      "a function that returns an Effect",
      "export const reserve = fn((count) => count);",
      "reserve: it returns an Effect, which tla-ts doesn't run",
    ],
    [
      "a function that a library makes",
      "export const reserve = debounce(() => {});",
      `reserve: ${NO_CODE}`,
    ],
    [
      "a function that the program makes, known by its type",
      "type Handler = () => void;\nconst make = (): Handler => () => {};\nexport const reserve = make();",
      `reserve: ${NO_CODE}`,
    ],
    ["a default function", "export default debounce(() => {});", `default: ${NO_CODE}`],
    [
      "a function that a destructuring declares",
      "const make = () => ({ reserve: () => 1 });\nexport const { reserve } = make();",
      "reserve: a destructuring declares it",
    ],
    [
      "a function that the program changes",
      "export let reserve = debounce(() => {});\nreserve = debounce(() => {});",
      "reserve: the program can change it",
    ],
  ])("says why it doesn't call %s", (_title, source, line) => {
    expect(getLines(source)).toEqual([`tla-ts calls no ${line}`, getSummary("2 functions")]);
  });

  it("says that it doesn't run the Effect that a called function returns", () => {
    expect(getLines("export const reserve = () => sync(() => 1);")).toEqual([
      "tla-ts calls reserve, but doesn't run the Effect it returns",
      undefined,
    ]);
  });

  it("says that it doesn't run the Effect that a method returns", () => {
    expect(
      getLines("export class Desk { free() { return 1; } reserve() { return sync(() => 1); } }"),
    ).toEqual(["tla-ts calls Desk.reserve, but doesn't run the Effect it returns", undefined]);
  });

  it("says nothing about values that aren't Effects and functions that it calls", () => {
    expect(
      getLines(
        "export const reserve = same(() => 1);\nexport const limits = store;\nexport class Effect {}\nexport const effect = new Effect();",
      ),
    ).toEqual(["tla-ts calls reserve by its type's signature (): 1", undefined]);
  });

  it("says nothing about results, errors and services, which Effect's types call Effects", () => {
    expect(
      getLines(
        "export const reserve = () => succeed();\nexport const refuse = () => fail();\nexport const result = succeed();\nexport const desk = service();",
      ),
    ).toEqual([undefined]);
  });

  it.each([
    [
      "a function called only from another export",
      "export const reserve = debounce(() => {});\nexport const run = () => reserve();",
    ],
    [
      "a function called through a helper",
      "export const { reserve } = { reserve: debounce(() => {}) };\nconst helper = () => reserve();\nexport const run = () => helper();",
    ],
    [
      "a function called through a constructor's argument",
      "class Timer { constructor(public done: () => void) {} }\nexport const reserve = debounce(() => {});\nconst timer = new Timer(reserve);\nexport const run = () => timer.done();",
    ],
    [
      "a function that an exported class calls",
      "export const reserve = debounce(() => {});\nexport class Desk { book() { reserve(); } }",
    ],
    [
      "a function called for the place of an assignment",
      "export const reserve = debounce(() => {});\nconst counts = [0];\ncounts[Number(reserve())] = 1;",
    ],
    [
      "a function called as the program starts",
      "export const reserve = debounce(() => {});\n[1].forEach(() => reserve());",
    ],
    [
      "a function that returns an Effect which another export runs",
      "export const reserve = fn((count) => count);\nexport const run = () => runSync(reserve(1));",
    ],
    [
      "an Effect that another export runs",
      "export const reserve = sync(() => 1);\nexport const run = () => runSync(reserve);",
    ],
    [
      "an Effect that another Effect runs",
      "export const reserve = sync(() => 1);\nconst both = gen(function* () { return yield* [reserve]; });\nexport const run = () => runSync(both);",
    ],
    [
      "an Effect that the program runs as it starts",
      "export const reserve = sync(() => 1);\nconst seats = runSync(reserve);",
    ],
    [
      "a called function whose Effect another export runs",
      "export const reserve = () => sync(() => 1);\nexport const run = () => runSync(reserve());",
    ],
    [
      "a method whose Effect another export runs",
      "export class Desk { reserve() { return sync(() => 1); } }\nexport const run = () => runSync(new Desk().reserve());",
    ],
  ])("names nothing for %s", (_title, source) => {
    expect(getLines(source).filter((line) => line?.includes("reserve") === true)).toEqual([]);
  });

  it.each([
    ["another Effect", "export const both = gen(function* () { return yield* [reserve]; });"],
    [
      "the Effect that a function returns",
      "export const both = () => gen(function* () { return yield* [reserve]; });",
    ],
    ["a Layer", "export const live = layer(reserve);"],
  ])("names an Effect that only %s uses", (_title, source) => {
    expect(getLines(`export const reserve = sync(() => 1);\n${source}`)).toContain(
      "tla-ts runs no reserve: it is an Effect",
    );
  });

  it.each([
    [
      "Effects",
      "sync(() => 1)",
      `tla-ts runs none of these 11 exports, which are Effects: ${NAMES.join(", ")}`,
      getSummary("12 functions and Effects"),
    ],
    [
      "functions that return Effects",
      "fn((count) => count)",
      `tla-ts calls none of these 11 exports, which return Effects that it doesn't run: ${NAMES.join(", ")}`,
      getSummary("12 functions"),
    ],
    [
      "functions without code",
      "debounce(() => {})",
      `tla-ts calls none of these 11 exports: ${NAMES.join(", ")}. For each, ${NO_CODE}`,
      getSummary("12 functions"),
    ],
    [
      "called functions",
      "() => sync(() => 1)",
      `tla-ts calls these 11 exports, but doesn't run the Effects they return: ${NAMES.join(", ")}`,
      undefined,
    ],
  ])("names more than ten %s on one line", (_title, initializer, line, summary) => {
    expect(getLines(exportAll(initializer))).toEqual([line, summary]);
  });

  it.each([
    ["a Layer", "export const live = layer(sync(size));", "tla-ts builds no live: it is a Layer"],
    [
      "a called function that returns a Layer",
      "export const live = () => layer(sync(size));",
      "tla-ts calls live, but doesn't build the Layer it returns",
    ],
    [
      "an Effect in an object",
      "export const desk = { limit: 1, reserve: sync(size) };",
      "tla-ts runs no reserve of desk: it is an Effect",
    ],
    [
      "two Effects in an object",
      "export const desk = { reserve: sync(size), cancel: sync(size) };",
      "tla-ts runs no reserve or cancel of desk: they are Effects",
    ],
    [
      "an Effect in an object that an interface describes",
      'import type { Effect } from "./library";\ninterface Desk { reserve: Effect<number> }\nconst make = (): Desk => ({ reserve: sync(size) });\nexport const desk = make();',
      "tla-ts runs no reserve of desk: it is an Effect",
    ],
    [
      "a Layer of a class",
      "export class Desk { static readonly live = layer(sync(size)); }",
      "tla-ts builds no static live of Desk: it is a Layer",
    ],
    [
      "a function that a library makes in an object",
      "export const desk = { reserve: debounce(() => {}) };",
      "tla-ts calls no reserve of desk: its code is in a package",
    ],
    [
      "an Effect in an array",
      "export const steps = [sync(size)];",
      "tla-ts runs no Effect in steps",
    ],
    [
      "a function that a library makes in an array",
      "export const steps = [debounce(() => {})];",
      "tla-ts calls no function in steps",
    ],
    [
      "a function of a package",
      'export { debounce } from "./library";',
      "tla-ts calls no debounce: its code is in a package",
    ],
    [
      "the functions of a package",
      'export * as all from "./library";',
      "tla-ts calls no function of all: its code is in a package",
    ],
    [
      "a value of type any",
      "export const loose = readAny(() => {});",
      "tla-ts can't tell whether loose is a function: its type is any",
    ],
  ])("says that it doesn't check %s", (_title, source, line) => {
    expect(getLines(source)).toContain(line);
  });

  it.each([
    ["a function", "export const queue = new Queue(() => {});"],
    ["a function in an object", "export const queue = new Queue({ handler: () => {} });"],
    ["a method", "export const queue = new Queue({ handler() {} });"],
    ["a function in an array", "export const queue = new Queue([[() => {}]]);"],
    [
      "a function in a constant",
      "const options = { handler: () => {} };\nexport const queue = new Queue(options);",
    ],
    ["another object with a function", "export const queue = new Queue(new Queue(() => {}));"],
    ["functions that a callback makes", "export const queue = new Queue([1].map(() => () => {}));"],
    [
      "a function in a chained call",
      'export const queue = new Queue().on("a", () => {}).on("b", size);',
    ],
    [
      "a function as the program starts",
      'export const queue = new Queue();\nqueue.on("a", () => {}).on("b", () => {});',
    ],
  ])("names a library's object to which the program gives %s", (_title, source) => {
    expect(getLines(source)).toContain(
      "tla-ts calls no method of queue: its code is in a package, and the program gives it a function",
    );
  });

  it.each([
    ["nothing", "export const queue = new Queue();"],
    ["data", "export const queue = new Queue({ limit: 1 });"],
    [
      "what a callback computed as the program started",
      "export const queue = new Queue([1, 2].map((count) => count + 1));",
    ],
    [
      "a function, and which another export uses",
      "export const queue = new Queue(() => {});\nexport const run = () => queue.push(1);",
    ],
  ])("doesn't name a library's object to which the program gives %s", (_title, source) => {
    expect(getLines(source).filter((line) => line?.includes("queue") === true)).toEqual([]);
  });

  it.each([
    [
      "an Effect of an object that another export runs",
      "export const desk = { reserve: sync(size) };\nexport const run = () => runSync(desk.reserve);",
    ],
    [
      "a library's function of an object that another export calls",
      "export const desk = { reserve: debounce(() => {}) };\nexport const run = () => desk.reserve();",
    ],
    [
      "a member of an object that another export passes on",
      "export const desk = { reserve: debounce(() => {}) };\nconst book = (place: { reserve: () => void }) => place.reserve();\nexport const run = () => book(desk);",
    ],
    [
      "a member of an annotated object that another export calls",
      "export const desk: { reserve: () => void } = { reserve: debounce(() => {}) };\nexport const run = () => desk.reserve();",
    ],
    [
      "a package's function that another export calls",
      'export { debounce as reserve } from "./library";\nexport const run = () => debounce(() => {});',
    ],
    ["constructors in an object", "export const desk = { reserve: String, cancel: Number };"],
  ])("names nothing for %s", (_title, source) => {
    expect(getLines(source).filter((line) => line?.includes("reserve") === true)).toEqual([]);
  });

  it("names the members that another export doesn't use", () => {
    expect(
      getLines(
        "export const desk = { reserve: sync(size), cancel: sync(size) };\nexport const run = () => runSync(desk.reserve);",
      ),
    ).toContain("tla-ts runs no cancel of desk: it is an Effect");
  });

  it("names an exported Effect once when an object holds it too", () => {
    const lines = getLines(
      "export const reserve = sync(size);\nexport const desk = { reserve, book: reserve };",
    );
    expect(lines.filter((line) => line?.includes("reserve") === true)).toEqual([
      "tla-ts runs no reserve: it is an Effect",
    ]);
  });

  it("counts Layers", () => {
    expect(
      getLines("export const live = layer(sync(size));\nexport default sync(size);"),
    ).toContain(getSummary("3 functions, Effects, and Layers"));
  });

  it.each([
    [
      "Layers",
      "layer(sync(size))",
      `tla-ts builds none of these 11 exports, which are Layers: ${NAMES.join(", ")}`,
    ],
    [
      "library objects",
      "new Queue(() => {})",
      `tla-ts calls no method of these 11 values: ${NAMES.join(", ")}. Their code is in a package, and the program gives each a function`,
    ],
    [
      "values of type any",
      "readAny()",
      `tla-ts can't tell which of these 11 exports are functions, as their type is any: ${NAMES.join(", ")}`,
    ],
    [
      "objects with Effects",
      "{ save: sync(size) }",
      `tla-ts runs none of these Effects of 11 exports: ${NAMES.map((name) => `${name} (save)`).join(", ")}`,
    ],
    [
      "objects with library functions",
      "{ save: debounce(() => {}) }",
      `tla-ts calls none of these members of 11 exports, whose code is in a package: ${NAMES.map((name) => `${name} (save)`).join(", ")}`,
    ],
  ])("names more than ten %s on one line", (_title, initializer, line) => {
    expect(getLines(exportAll(initializer))).toContain(line);
  });
});
