import ts from "@typescript/typescript6";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vite-plus/test";
import { getExportLines } from "../../src/typescript/spec/export-lines";
import { frameModel } from "../../src/typescript/spec/frame";
import { getClassInstances, getInstanceText } from "../../src/typescript/spec/instances";

const LIBRARY = `declare const EffectTypeId: unique symbol;
declare const LayerTypeId: unique symbol;
export interface Effect<A> { readonly "~effect/Effect": A }
export interface OldEffect<A> { readonly [EffectTypeId]: A }
export declare const sync: <A>(run: () => A) => Effect<A>;
export declare const syncOld: <A>(run: () => A) => OldEffect<A>;
export declare const fn: <A>(run: (count: 1 | 2) => A) => (count: 1 | 2) => Effect<A>;
export declare const debounce: <Args extends unknown[]>(run: (...args: Args) => void) => (...args: Args) => void;
export declare const same: <Run>(run: Run) => Run;
export declare const store: { limit: number };
export declare const runSync: <A>(effect: Effect<A>) => A;
export declare const gen: <A>(run: () => Generator<unknown, A>) => Effect<A>;
export declare const layer: (effect: Effect<unknown>) => { readonly "~effect/Layer": unknown };
export declare const layerOld: (effect: OldEffect<unknown>) => { readonly [LayerTypeId]: unknown };
export declare const readAny: (run?: unknown) => any;
export declare class Queue { constructor(options?: unknown); push(count: number): void; on(name: string, run: () => void): this; start(): this }
`;

const EFFECT_3 = `declare const EffectTypeId: unique symbol;
declare const TagTypeId: unique symbol;
declare const OptionTypeId: unique symbol;
interface VarianceStruct<A> { readonly _A: (_: never) => A }
export interface Effect<out A> { readonly [EffectTypeId]: VarianceStruct<A> }
export interface None<A> extends Effect<A> { readonly _tag: "None"; readonly [OptionTypeId]: unknown }
export interface Some<A> extends Effect<A> { readonly _tag: "Some"; readonly value: A; readonly [OptionTypeId]: unknown }
export type Wrapped<A> = None<A> | Some<A>;
export interface Success<A> extends Effect<A> { readonly _tag: "Success"; readonly value: A }
export interface Failure<A> extends Effect<A> { readonly _tag: "Failure"; readonly cause: unknown }
export interface YieldableError extends Error { readonly [EffectTypeId]: VarianceStruct<never> }
export interface Key<A> extends Effect<A> { readonly [TagTypeId]: unknown; readonly Service: A }
`;

const EFFECT_4 = `interface Variance<A> { _A: (_: never) => A }
export interface Effect<out A> { readonly "~effect/Effect": Variance<A> }
export interface Success<A> extends Effect<A> { readonly "~effect/Exit": unknown; readonly _tag: "Success"; readonly value: A }
export interface Failure<A> extends Effect<A> { readonly "~effect/Exit": unknown; readonly _tag: "Failure"; readonly cause: unknown }
export type Wrapped<A> = Success<A> | Failure<A>;
export interface YieldableError extends Error { readonly "~effect/Effect": Variance<never> }
export interface Key<A> extends Effect<A> { readonly "~effect/Context/Service": unknown; readonly Service: A }
`;

const EFFECT_VALUES = `
export type Exit<A> = Success<A> | Failure<A>;
export interface SoldOut extends YieldableError { readonly _tag: "SoldOut" }
export declare const sync: <A>(run: () => A) => Effect<A>;
export declare const wrap: <A>(value: A) => Wrapped<A>;
export declare const exit: <A>(value: A) => Exit<A>;
export declare const refuse: () => SoldOut;
export declare const service: <A>(name: string) => Key<A>;
`;

const IMPORTS = `import { debounce, fn, gen, layer, layerOld, Queue, readAny, runSync, same, store, sync, syncOld } from "./library";
export const size = () => 1;
`;

const getLines = (source: string, files: Readonly<Record<string, string>> = {}) => {
  const directory = mkdtempSync(join(tmpdir(), "tla-ts-skipped-"));
  const path = join(directory, "entry.ts");
  writeFileSync(join(directory, "library.d.ts"), LIBRARY);
  writeFileSync(join(directory, "effect-3.d.ts"), EFFECT_3 + EFFECT_VALUES);
  writeFileSync(join(directory, "effect-4.d.ts"), EFFECT_4 + EFFECT_VALUES);
  for (const [name, text] of Object.entries(files)) writeFileSync(join(directory, name), text);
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
    [
      "an Effect behind a written type",
      "export const reserve: unknown = sync(() => 1);",
      "reserve",
    ],
    ["an Effect behind a cast", "export const reserve = sync(() => 1) as unknown;", "reserve"],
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
      "a function of an exported pattern over a constant",
      "const pair = { reserve: (count: 1 | 2) => count };\nexport const { reserve } = pair;",
      "reserve: a destructuring declares it",
    ],
    [
      "a function that an array holds",
      "const made: ((count: 1 | 2) => number)[] = [(count) => count];\nexport const reserve = made[0];",
      `reserve: ${NO_CODE}`,
    ],
    [
      "a function behind a cast",
      "let made: (count: number) => number = (count) => count;\nexport const reserve = made as (count: 1 | 2) => number;",
      `reserve: ${NO_CODE}`,
    ],
    [
      "a function that the program changes",
      "export let reserve = debounce(() => {});\nreserve = debounce(() => {});",
      "reserve: the program can change it",
    ],
    [
      "a function behind a written type",
      "export const reserve: unknown = debounce(() => {});",
      "reserve: its type doesn't show that it's a function",
    ],
    [
      "a function that a typed list holds",
      "type Handler = () => void;\nexport const reserve = debounce(() => {});\nexport const all: Handler[] = [reserve];",
      `reserve: ${NO_CODE}`,
    ],
    [
      "a function that an object holds",
      "export const reserve = debounce(() => {});\nexport const all = { reserve };",
      `reserve: ${NO_CODE}`,
    ],
  ])("says why it doesn't call %s", (_title, source, line) => {
    expect(getLines(source)).toEqual([`tla-ts calls no ${line}`, getSummary("2 functions")]);
  });

  it("calls a function behind a written type", () => {
    expect(getLines("export const reserve: unknown = () => 1;")).toEqual([undefined]);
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
      "a function of a list that another export calls",
      "export const reserve = debounce(() => {});\nconst all = [reserve];\nexport const run = () => all[0]();",
    ],
    [
      "an Effect that a listed call runs",
      "export const reserve = sync(() => 1);\nexport const all = [runSync(reserve)];",
    ],
    [
      "a function of a module that only a called function's Effect passes",
      'import * as all from "./entry";\nexport const reserve = debounce(() => {});\nconst take = (module: typeof all) => module.reserve();\nexport const run = () => take(undefined as never);\nexport const book = () => sync(() => take(all));',
    ],
    [
      "a function of a module that another export holds",
      'import * as all from "./entry";\nexport const reserve = debounce(() => {});\nconst hold = (module: unknown) => module === 1;\nconst take = (module: typeof all) => module.reserve();\nexport const run = () => hold(all);\nexport const book = () => sync(() => take(undefined as never));',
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
    ["by its name in quotes", 'new Desk()["reserve"]()'],
    ["through a destructuring", "take(new Desk())"],
    ["through a destructuring that renames it", "takeAs(new Desk())"],
    ["of a class with another name", "new Table().reserve()"],
  ])("names nothing for a method that another export calls %s", (_title, call) => {
    expect(
      getLines(
        `export class Desk { reserve() { return sync(() => 1); } }
const Table = Desk;
const take = ({ reserve }: Desk) => reserve();
const takeAs = ({ reserve: book }: Desk) => book();
export const run = () => runSync(${call});`,
      ).filter((line) => line?.includes("Desk.reserve") === true),
    ).toEqual([]);
  });

  it.each([
    ["its name", "all.reserve"],
    ["its name in quotes", 'all["reserve"]'],
    ["the name of its export", "all.book"],
    ["its default export", "all.default"],
  ])("names nothing for an Effect that another export runs by %s in a module", (_title, effect) => {
    expect(
      getLines(
        `import * as all from "./entry";
export const reserve = sync(() => 1);
export { reserve as book };
export default reserve;
export const run = () => runSync(${effect});`,
      ).filter((line) => line?.includes("Effect") === true),
    ).toEqual([]);
  });

  it.each([
    ["the program itself", 'import * as all from "./entry";', "module.reserve", {}],
    [
      "a module that it exports as a value",
      'import { all } from "./entry";\nexport * as all from "./entry";',
      "module.reserve",
      {},
    ],
    [
      "a file that exports everything of another one",
      'import * as all from "./barrel";',
      "module.reserve",
      { "barrel.ts": 'export * from "./entry";' },
    ],
    [
      "a file that exports a module",
      'import * as all from "./barrel";',
      "module.inner.reserve",
      { "barrel.ts": 'export * as inner from "./entry";' },
    ],
    [
      "a file that exports a module that it imports",
      'import * as all from "./barrel";',
      "module.inner.reserve",
      { "barrel.ts": 'import * as inner from "./entry";\nexport { inner };' },
    ],
    [
      "two files that export each other",
      'import * as all from "./barrel";',
      "module.other.inner.reserve",
      {
        "barrel.ts": 'export * as other from "./other";',
        "other.ts": 'export * as barrel from "./barrel";\nexport * as inner from "./entry";',
      },
    ],
    [
      "a declaration file",
      'import * as all from "./barrel";',
      "module.reserve",
      { "barrel.d.ts": 'export * from "./entry";' },
    ],
    [
      "a CommonJS file",
      'import all from "./barrel.cjs";',
      "module.reserve",
      { "barrel.d.cts": 'import * as entry from "./entry";\nexport = entry;' },
    ],
  ])("names nothing for an Effect that a function runs from %s", (_title, source, use, files) => {
    expect(
      getLines(
        `${source}
export const reserve = sync(() => 1);
const take = (module: typeof all) => runSync(${use});
export const run = () => take(all);`,
        files,
      ).filter((line) => line?.includes("reserve") === true),
    ).toEqual([]);
  });

  it.each([
    ["a missing file", 'import * as all from "./missing";', {}],
    [
      "a file that exports a missing one",
      'import * as all from "./barrel";',
      { "barrel.ts": 'export * as inner from "./missing";' },
    ],
  ])("names nothing for an Effect that a function may run from %s", (_title, source, files) => {
    expect(
      getLines(
        `${source}
export const reserve = sync(() => 1);
const take = (module: typeof import("./entry")) => runSync(module.reserve);
export const run = () => take(all);`,
        files,
      ).filter((line) => line?.includes("reserve") === true),
    ).toEqual([]);
  });

  it("names nothing for an Effect that another export runs through a second file", () => {
    expect(
      getLines(
        'import * as all from "./barrel";\nexport const reserve = sync(() => 1);\nexport const run = () => runSync(all.reserve);',
        { "barrel.ts": 'export * from "./entry";' },
      ).filter((line) => line?.includes("reserve") === true),
    ).toEqual([]);
  });

  it("names an Effect that only a value with the same name as a member uses", () => {
    expect(
      getLines(
        'import * as all from "./small";\nexport const reserve = sync(() => 1);\nconst take = (module: typeof all) => module.count;\nconst read = (module: typeof import("./entry")) => runSync(module.reserve);\nexport const run = () => [take(all), read(undefined as never)];',
        { "small.ts": "export const count = 1;" },
      ),
    ).toContain("tla-ts runs no reserve: it is an Effect");
  });

  it("names the Effects of a module when another export uses something else of it", () => {
    expect(
      getLines(
        'import { all } from "./entry";\nexport * as all from "./entry";\nexport const reserve = sync(() => 1);\nexport const both = gen(function* () { return yield* [reserve]; });\nexport const run = () => all.size();',
      ),
    ).toEqual(
      expect.arrayContaining([
        "tla-ts runs no reserve: it is an Effect",
        "tla-ts runs no both: it is an Effect",
      ]),
    );
  });

  it("names an Effect that another export runs by a computed name", () => {
    expect(
      getLines(
        'import * as all from "./entry";\nexport const reserve = sync(() => 1);\nconst name = "reserve";\nexport const run = () => runSync(all[name]);',
      ),
    ).toContain("tla-ts runs no reserve: it is an Effect");
  });

  it.each([
    ["another Effect", "export const both = gen(function* () { return yield* [reserve]; });"],
    [
      "the Effect that a function returns",
      "export const both = () => gen(function* () { return yield* [reserve]; });",
    ],
    ["a Layer", "export const live = layer(reserve);"],
    [
      "a function that returns an Effect from a library",
      "export const both = fn(() => runSync(reserve));",
    ],
    [
      "an Effect behind a written type",
      "export const both: unknown = gen(function* () { return yield* [reserve]; });",
    ],
    ["a list", "export const all: unknown[] = [reserve];"],
    [
      "an Effect in an object",
      "export const desk = { both: gen(function* () { return yield* [reserve]; }) };",
    ],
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
      "a Layer of Effect 3",
      "export const live = layerOld(syncOld(size));",
      "tla-ts builds no live: it is a Layer",
    ],
    [
      "an Effect behind the written type any",
      "export const reserve: any = sync(size);",
      "tla-ts runs no reserve: it is an Effect",
    ],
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
      "tla-ts calls no reserve of desk: it doesn't see its code",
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
      "tla-ts can't tell from its type whether loose is a function",
    ],
    [
      "a value of type any behind the written type unknown",
      "export const loose: unknown = readAny(() => {});",
      "tla-ts can't tell from its type whether loose is a function",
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
    ["a function in a chained call", 'export const queue = new Queue().on("a", () => {}).start();'],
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
    [
      "a package's functions of which another export calls one",
      'import * as reserve from "./library";\nexport { reserve };\nexport const run = () => reserve.debounce(() => {});',
    ],
    [
      "a package's functions when another export imports one by name",
      'export * as reserve from "./library";\nexport const run = () => debounce(() => {});',
    ],
    [
      "a list of an exported function",
      "export const list = [size];\nexport const reserve = [size];",
    ],
    [
      "an Effect of a class that another export runs",
      "export class Desk { reserve = sync(size); }\nexport const run = () => runSync(new Desk().reserve);",
    ],
    ["constructors in an object", "export const desk = { reserve: String, cancel: Number };"],
    ["a value with a written type", "export const reserve: { seats: number } = readAny();"],
    ["a class with a written type", "export const reserve: new () => Date = readAny();"],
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
      `tla-ts can't tell from their types which of these 11 exports are functions: ${NAMES.join(", ")}`,
    ],
    [
      "objects with Effects",
      "{ save: sync(size) }",
      `tla-ts runs none of these Effects of 11 exports: ${NAMES.map((name) => `${name} (save)`).join(", ")}`,
    ],
    [
      "objects with library functions",
      "{ save: debounce(() => {}) }",
      `tla-ts calls none of these members of 11 exports, whose code it doesn't see: ${NAMES.map((name) => `${name} (save)`).join(", ")}`,
    ],
  ])("names more than ten %s on one line", (_title, initializer, line) => {
    expect(getLines(exportAll(initializer))).toContain(line);
  });

  it.each([
    [
      "Effects",
      "sync(() => 1)",
      (names: string) => `tla-ts runs none of these 31 exports, which are Effects: ${names}`,
    ],
    [
      "functions without code",
      "debounce(() => {})",
      (names: string) => `tla-ts calls none of these 31 exports: ${names}. For each, ${NO_CODE}`,
    ],
  ])("names the first ten of more than thirty %s", (_title, initializer, print) => {
    const names = Array.from({ length: 31 }, (_value, index) => `reserve${index}`);
    expect(
      getLines(names.map((name) => `export const ${name} = ${initializer};`).join("\n"))[0],
    ).toBe(print(`${names.slice(0, 10).join(", ")}, and 21 more`));
  });
});

describe.each(["effect-3", "effect-4"])("recognize the types of %s", (library) => {
  const getEffectLines = (source: string) =>
    getLines(
      `import type { Effect, Exit, Wrapped } from "./${library}";\nimport { exit, refuse, service, sync as run, wrap } from "./${library}";\n${source}`,
    ).slice(0, -1);

  it.each([
    [
      "an Effect",
      "export const reserve = run(() => 1);",
      "tla-ts runs no reserve: it is an Effect",
    ],
    [
      "a function that returns an Effect",
      "export const reserve = () => run(() => 1);",
      "tla-ts calls reserve, but doesn't run the Effect it returns",
    ],
    [
      "a function that returns an Effect or a result",
      "export const reserve = (id: 1 | 2): Effect<number> | Wrapped<number> | Exit<number> => id === 1 ? run(() => 1) : wrap(1);",
      "tla-ts calls reserve, but doesn't run the Effect it returns",
    ],
    [
      "a value of the program's own type that extends Effect",
      'interface Job extends Effect<number> { readonly _tag: "Job"; readonly message: string }\nexport const reserve: Job = Object.assign(run(() => 1), { _tag: "Job" as const, message: "" });',
      "tla-ts runs no reserve: it is an Effect",
    ],
  ])("names %s", (_title, source, line) => {
    expect(getEffectLines(source)).toEqual([line]);
  });

  it.each([
    ["a function that returns an Option or an Exit", "export const reserve = () => wrap(1);"],
    ["an Exit", "export const reserve = exit(1);"],
    ["a function that returns an Exit", "export const reserve = () => exit(1);"],
    ["a tagged error", "export const reserve = refuse();"],
    ["a function that returns a tagged error", "export const reserve = () => refuse();"],
    ["a service key", 'export const reserve = service<number>("Desk");'],
  ])("names nothing for %s", (_title, source) => {
    expect(getEffectLines(source)).toEqual([]);
  });
});
