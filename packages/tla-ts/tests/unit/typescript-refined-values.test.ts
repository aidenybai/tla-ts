import { join } from "node:path";
import { describe, expect, it } from "vite-plus/test";
import { desugar } from "../../src/contracts/desugar";
import { createLanguageSystem } from "../../src/contracts/language-system";
import { check } from "../../src/parallel";
import { compileModelToJsTla } from "../../src/typescript/spec/model";
import { prepareRuntime } from "../../src/typescript/spec/prepare";
import { createMemorySystem } from "../../src/typescript/system";

const runtime = prepareRuntime(join(import.meta.dirname, "../../ecmascript"));

const getOutcome = async (source: string, target: string, abstract: string) => {
  const fileName = "model.ts";
  const files = new Map([[target, abstract]]);
  const system = createLanguageSystem(createMemorySystem(files, { fileName, source }), "check");
  const compiled = compileModelToJsTla(desugar(source, fileName, "check"), fileName, runtime, {
    system,
  });
  if (compiled.isScript) throw new Error("Expected a stateful model, got a script");
  const result = await check({
    ...compiled,
    config: compiled.config.includes("CHECK_DEADLOCK")
      ? compiled.config
      : `${compiled.config}\nCHECK_DEADLOCK FALSE`,
    workers: 1,
    onPrint: () => {},
  });
  return result.failure === undefined
    ? result.status
    : `${result.status}: ${result.failure.message}`;
};

const PRELUDE = `
const key = {};
const symbol = Symbol("key");
class Box {
  #step;
  constructor(step) { this.#step = step; }
  get step() { return this.#step; }
}
class Point {
  constructor(x) { this.x = x; }
  get double() { return this.#twice(); }
  #twice() { return this.x * 2; }
}
class Left {}
class Right {}
class Counter { static { this.prototype.total = 1; } }
class Total { static { this.prototype.total = 2; } }
class Names extends Map {}
function* count(step) { yield step; }
`;

const getProgram = (create: string, target: string) => `import { TLA } from "tla";
${PRELUDE.replaceAll(/\((step|x)\)/g, "($1: any)")
  .replaceAll("  #step;", "  #step: any;")
  .replace("class Point {", "class Point {\n  x: any;")}
const create = (step: 1 | 2): any => ${create};
let held: any = create(1);
export const replace = () => {
  held = create(2);
};
export const refines = TLA.refines("${target}", () => ({ held }));
`;

const getInNode = (create: string, read: string) => {
  const readStep = new Function("step", `${PRELUDE}const value = ${create};\nreturn ${read};`);
  return [readStep(1), readStep(2)];
};

const ANY = `---- MODULE Any ----
VARIABLES held
Init == TRUE
Next == TRUE
====
`;

const FIXED = `---- MODULE Fixed ----
VARIABLES held
Init == TRUE
Next == FALSE
====
`;

interface Pair {
  kind: string;
  create: string;
  read: string;
  reason: string;
}

const HIDDEN: Pair[] = [
  {
    kind: "functions",
    create: "step === 1 ? () => 1 : () => 2",
    read: "value()",
    reason: "a function",
  },
  {
    kind: "closures",
    create: "((held) => () => held)(step)",
    read: "value()",
    reason: "a function",
  },
  { kind: "Dates", create: "new Date(step)", read: "value.getTime()", reason: "a Date" },
  { kind: "RegExps", create: 'new RegExp("a" + step)', read: "value.source", reason: "a RegExp" },
  {
    kind: "number objects",
    create: "new Number(step)",
    read: "value.valueOf()",
    reason: "a number object",
  },
  {
    kind: "typed arrays",
    create: "new Uint8Array([step])",
    read: "value[0]",
    reason: "a built-in object of the class typedArray",
  },
  {
    kind: "ArrayBuffers",
    create: "new ArrayBuffer(step)",
    read: "value.byteLength",
    reason: "a built-in object of the class arrayBuffer",
  },
  { kind: "Errors", create: 'new Error("m" + step)', read: "value.message", reason: "an Error" },
  {
    kind: "Promises",
    create: "step === 1 ? Promise.resolve(1) : new Promise(() => {})",
    read: 'process.getBuiltinModule("node:util").inspect(value)',
    reason: "a Promise",
  },
  {
    kind: "WeakMaps",
    create: "new WeakMap([[key, step]])",
    read: "value.get(key)",
    reason: "a built-in object of the class weakMap",
  },
  { kind: "Proxies", create: "new Proxy({ step }, {})", read: "value.step", reason: "a Proxy" },
  {
    kind: "generators",
    create: "count(step)",
    read: "value.next().value",
    reason: "a built-in object of the class generator",
  },
  {
    kind: "arguments",
    create: "(function () { return arguments; })(step)",
    read: "value[0]",
    reason: "an arguments object",
  },
  {
    kind: "private fields",
    create: "new Box(step)",
    read: "value.step",
    reason: "an object with a private field",
  },
  {
    kind: "symbol keys",
    create: "({ [symbol]: step })",
    read: "value[symbol]",
    reason: "an object with a symbol as a key",
  },
  {
    kind: "hidden properties",
    create: 'Object.defineProperty({}, "step", { value: step, configurable: true })',
    read: "value.step",
    reason: "an object with a property that isn't enumerable",
  },
  {
    kind: "properties of an array",
    create: "Object.assign([1], { step })",
    read: "value.step",
    reason: "a collection with a property of its own",
  },
  {
    kind: "properties of a Set",
    create: "Object.assign(new Set(), { step })",
    read: "value.step",
    reason: "a collection with a property of its own",
  },
  {
    kind: "inherited values",
    create: "Object.create({ step })",
    read: "value.step",
    reason: "an object that inherits a value",
  },
  {
    kind: "values of a class's prototype",
    create: "step === 1 ? new Counter() : new Total()",
    read: "value.total",
    reason: "an object that inherits a value",
  },
  {
    kind: "a Set with equal objects",
    create: "new Set(step === 1 ? [{ a: 1 }] : [{ a: 1 }, { a: 1 }])",
    read: "value.size",
    reason: "a Set with elements that have one TLA+ value",
  },
  {
    kind: "a Map with equal keys",
    create: "new Map(step === 1 ? [[{ a: 1 }, 5]] : [[{ a: 1 }, 5], [{ a: 1 }, 6]])",
    read: "value.size",
    reason: "a Map with keys that have one TLA+ value",
  },
];

const SWAPPED: Pair[] = [
  {
    kind: "NaN and its text",
    create: 'step === 1 ? NaN : "NaN"',
    read: "typeof value",
    reason: "a number and a string",
  },
  {
    kind: "a fraction and its text",
    create: 'step === 1 ? 1.5 : "1.5"',
    read: "typeof value",
    reason: "a number and a string",
  },
  {
    kind: "a large number and its text",
    create: 'step === 1 ? 3000000000 : "3000000000"',
    read: "typeof value",
    reason: "a number and a string",
  },
  { kind: "0 and -0", create: "step === 1 ? 0 : -0", read: "1 / value", reason: "a number and -0" },
  {
    kind: "undefined and a hole",
    create: "step === 1 ? [undefined] : new Array(1)",
    read: "0 in value",
    reason: "undefined and a hole",
  },
  {
    kind: "an empty array and an empty object",
    create: "step === 1 ? [] : {}",
    read: "Array.isArray(value)",
    reason: "an array and an object",
  },
  {
    kind: "an empty Map and an empty object",
    create: "step === 1 ? new Map() : {}",
    read: "value instanceof Map",
    reason: "a Map and an object",
  },
  {
    kind: "a Map and an object",
    create: 'step === 1 ? new Map([["a", 1]]) : { a: 1 }',
    read: "value.a",
    reason: "a Map and an object",
  },
  {
    kind: "a Map and an array",
    create: "step === 1 ? new Map([[1, 5]]) : [5]",
    read: "value.length",
    reason: "a Map and an array",
  },
  {
    kind: "an array and an object",
    create: "step === 1 ? [5] : { 1: 5 }",
    read: "value[1]",
    reason: "an array and an object",
  },
  {
    kind: "an instance and an object",
    create: "step === 1 ? new Point(1) : { x: 1 }",
    read: "value.double",
    reason: "an object of the class Point and an object",
  },
  {
    kind: "instances of two classes",
    create: "step === 1 ? new Left() : new Right()",
    read: "value.constructor.name",
    reason: "an object of the class Left and an object of the class Right",
  },
  {
    kind: "a Map and one of a subclass",
    create: "step === 1 ? new Map() : new Names()",
    read: "value instanceof Names",
    reason: "a Map and a Map of the class Names",
  },
  {
    kind: "objects with and without a prototype",
    create: "step === 1 ? {} : Object.create(null)",
    read: '"toString" in value',
    reason: "an object and an object with no prototype",
  },
  {
    kind: "a number and its text inside a Set",
    create: 'new Set([step === 1 ? 1.5 : "1.5", "other" + step])',
    read: "value.has(1.5)",
    reason: "a number and a string",
  },
  {
    kind: "a number and its text as a Map's key",
    create: 'new Map([[step === 1 ? 1.5 : "1.5", step]])',
    read: "value.has(1.5)",
    reason: "a number and a string",
  },
  {
    kind: "an array and an object next to a change",
    create: "({ list: step === 1 ? [] : {}, count: step })",
    read: "Array.isArray(value.list)",
    reason: "an array and an object",
  },
  {
    kind: "a number and its text in an array's first element",
    create: '[step === 1 ? 1.5 : "1.5", step]',
    read: "typeof value[0]",
    reason: "a number and a string",
  },
  {
    kind: "a number and its text in an array's last element",
    create: '[step, step === 1 ? 1.5 : "1.5"]',
    read: "typeof value[1]",
    reason: "a number and a string",
  },
  {
    kind: "a number and its text in a Map's value",
    create: 'new Map<string, unknown>([["a", step], ["b", step === 1 ? 1.5 : "1.5"]])',
    read: 'typeof value.get("b")',
    reason: "a number and a string",
  },
  {
    kind: "a number and its text in a Map's value with a number as key",
    create: 'new Map<number, unknown>([[7, step], [8, step === 1 ? 1.5 : "1.5"]])',
    read: "typeof value.get(8)",
    reason: "a number and a string",
  },
  {
    kind: "a number and its text in an object's property with an index",
    create: '({ 7: step, 8: step === 1 ? 1.5 : "1.5" })',
    read: "typeof value[8]",
    reason: "a number and a string",
  },
];

describe("a value that a step replaces in TLA.refines", () => {
  it.each([...HIDDEN, ...SWAPPED])("is told apart in Node: $kind", (pair) => {
    const [first, second] = getInNode(pair.create, pair.read);
    expect(Object.is(first, second)).toBe(false);
  });

  it.each(HIDDEN)("stops at $kind", async (pair) => {
    expect(await getOutcome(getProgram(pair.create, "./Fixed.tla"), "Fixed.tla", FIXED)).toContain(
      `tla-ts can't show held in refines, which TLA.refines takes: it holds ${pair.reason}`,
    );
  });

  it.each(SWAPPED)("stops at a step between $kind", async (pair) => {
    expect(await getOutcome(getProgram(pair.create, "./Any.tla"), "Any.tla", ANY)).toContain(
      `tla-ts can't tell the change of held in refines, which TLA.refines takes: ${pair.reason} have one TLA+ value`,
    );
  });
});

it.each([
  [
    "an object that holds itself",
    "((node) => { node.self = node; return node; })({ step } as any)",
  ],
  ["a long list", "Array.from({ length: 100 }).reduce((next: any) => ({ next }), { step } as any)"],
])("stops at %s", async (_kind, create) => {
  expect(await getOutcome(getProgram(create, "./Any.tla"), "Any.tla", ANY)).toContain(
    "tla-ts can't show an object that holds itself",
  );
});

it("stops at a symbol", async () => {
  expect(await getOutcome(getProgram("[symbol, step]", "./Any.tla"), "Any.tla", ANY)).toContain(
    "tla-ts can't show a symbol",
  );
});

it("shows an object in two places like two equal objects", async () => {
  const create = "((part) => step === 1 ? [part, part] : [part, { a: 1 }])({ a: 1 })";
  expect(await getOutcome(getProgram(create, "./Fixed.tla"), "Fixed.tla", FIXED)).toBe("success");
});

it("stops at a hidden change that another value separates", async () => {
  const source = `import { TLA } from "tla";
let held: any = new Date(1);
let phase = 0;
export const next = () => {
  if (phase === 2) return;
  phase += 1;
  held = phase === 1 ? 5 : new Date(2);
};
export const refines = TLA.refines("./Any.tla", () => ({ held }));
`;
  expect(await getOutcome(source, "Any.tla", ANY)).toContain("it holds a Date");
});

it("stops at a hidden part in a program that takes no step", async () => {
  const source = `import { TLA } from "tla";
const held = new Date(1);
let count = 0;
export const read = () => held.getTime() + count;
export const refines = TLA.refines("./Held.tla", () => ({ held }));
`;
  const abstract = HELD.replace("FIRST", "<<>>").replace("SECOND", "<<>>");
  expect(await getOutcome(source, "Held.tla", abstract)).toContain("it holds a Date");
});

it.each([
  ["./Any.tla", ANY],
  ["./abstract.ts", "let held = 1;\nexport const replace = () => {\n  held = 2;\n};\n"],
])("stops at a getter with the target %s", async (target, abstract) => {
  const program = getProgram("[{ get step() { return 1; } }]", target);
  expect(await getOutcome(program, target.slice(2), abstract)).toContain(
    "tla-ts can't show an accessor",
  );
});

const HELD = `---- MODULE Held ----
CONSTANTS TsNull, TsUndefined
VARIABLES held
First == FIRST
Second == SECOND
Init == held = First
Next == held = First /\\ held' = Second
====
`;

it.each([
  ["an instance with public fields", "new Point(step)", "[x |-> 1]", "[x |-> 2]"],
  ["a Map", 'new Map([["a", step]])', "[a |-> 1]", "[a |-> 2]"],
  ["an array that starts empty", "step === 1 ? [] : [5]", "<<>>", "<<5>>"],
  ["an object that starts empty", "step === 1 ? {} : { a: 1 }", "<<>>", "[a |-> 1]"],
  ["a fraction", "step + 0.5", '"1.5"', '"2.5"'],
  ["a timestamp", "1700000000000 + step", '"1700000000001"', '"1700000000002"'],
  ["a Set", "new Set([step])", "{1}", "{2}"],
  [
    "undefined and null",
    "[undefined, step === 1 ? null : 1]",
    "<<TsUndefined, TsNull>>",
    "<<TsUndefined, 1>>",
  ],
])("keeps the TLA+ value of %s", async (_kind, create, first, second) => {
  const abstract = HELD.replace("FIRST", first).replace("SECOND", second);
  expect(await getOutcome(getProgram(create, "./Held.tla"), "Held.tla", abstract)).toBe("success");
  expect(
    await getOutcome(
      getProgram(create, "./Held.tla"),
      "Held.tla",
      abstract.replace("held' = Second", "FALSE"),
    ),
  ).toContain("liveness-violation");
});

it("reads only the fields that the abstract model names", async () => {
  const source = getProgram("step", "./Held.tla").replace("({ held })", "({ held, replace })");
  const abstract = HELD.replace("FIRST", "1").replace("SECOND", "2");
  expect(await getOutcome(source, "Held.tla", abstract)).toBe("success");
});

describe("a TypeScript target", () => {
  const getTarget = (create: string) => `${PRELUDE.replaceAll(/\((step|x)\)/g, "($1: any)")
    .replaceAll("  #step;", "  #step: any;")
    .replace("class Point {", "class Point {\n  x: any;")}
const create = (step: 1 | 2): any => ${create};
let held: any = create(1);
export const replace = () => {
  held = create(2);
};
`;

  it.each([
    ["a fraction", "step + 0.5"],
    ["-0", "step === 1 ? 1 : -0"],
    ["NaN and its text", 'step === 1 ? NaN : "NaN"'],
    ["an empty array and an empty object", "step === 1 ? [] : {}"],
    ["a hole", "step === 1 ? [undefined] : new Array(1)"],
    ["a Map", 'new Map([["a", step], [1.5, step]])'],
    ["a Set with a number and its text", 'new Set([1.5, "1.5", step])'],
    ["an instance", "new Point(step)"],
  ])("compares %s exactly", async (_kind, create) => {
    const program = getProgram(create, "./abstract.ts");
    expect(await getOutcome(program, "abstract.ts", getTarget(create))).toBe("success");
    expect(
      await getOutcome(program, "abstract.ts", getTarget(create.replaceAll("step", "(step && 1)"))),
    ).toContain("liveness-violation");
  });

  it("stops at a hidden part of the abstract model's value", async () => {
    await expect(
      getOutcome(getProgram("step", "./abstract.ts"), "abstract.ts", getTarget("new Date(step)")),
    ).rejects.toThrow("it holds a Date");
  });

  it("compares the values of the target's view exactly", async () => {
    const target = (first: string) => `import { TLA } from "tla";
const box: { value: any; calls: number } = { value: ${first}, calls: 0 };
export const replace = () => {
  box.value = "NaN";
  box.calls = 1;
};
export const view = TLA.view(() => ({ held: box.value }));
`;
    const program = getProgram('step === 1 ? NaN : "NaN"', "./abstract.ts");
    expect(await getOutcome(program, "abstract.ts", target("NaN"))).toBe("success");
    expect(await getOutcome(program, "abstract.ts", target('"NaN"'))).toContain(
      "liveness-violation",
    );
  });
});
