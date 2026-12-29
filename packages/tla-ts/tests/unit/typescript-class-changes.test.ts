import { execFile } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vite-plus/test";

const DIST_CLI = join(import.meta.dirname, "../../dist/cli.js");

const BOX = "class Box { size() { return 1; } }";
const LAZY = `class Box { value = 1; }
let isReady = false;
`;
const IS_SAFE =
  "export const isSafe = TLA.forall((step: 0 | 1) => (new Box() as any).size() + step < 3);";
const IS_STATIC_SAFE =
  "export const isSafe = TLA.forall((step: 0 | 1) => (Box as any).size() + step < 3);";

const getSetup = (change: string, isSafe = "(new Box() as any).size() + step < 3") => `${LAZY}
const setup = () => {
  if (isReady) return;
  isReady = true;
  ${change}
};
export const isSafe = TLA.forall((step: 0 | 1) => { setup(); return ${isSafe}; });`;

const getMaker = (size: number, isSafe: string, added = "") => `
const build = (name: string, setup: (instance: any, def: number) => void, members: Record<string, () => number>) => {
  const ready = new WeakSet<object>();
  class Definition {}
  Object.defineProperty(Definition, "name", { value: name });
  function Made(this: any, def: number) {
    const instance: any = this instanceof (Made as any) ? this : new Definition();
    const home = Object.getPrototypeOf(instance);
    if (!ready.has(home)) {
      ready.add(home);
      for (const key of Object.keys(members)) Object.defineProperty(home, key, { value: members[key], configurable: true });
    }
    setup(instance, def);
    return instance;
  }
  ${added}
  return Made as any;
};
const Num = build("Num", (instance, def) => { instance.def = def; }, { size: () => ${size} });
const made = Num(1);
export const isSafe = TLA.forall((step: 0 | 1) => ${isSafe});`;

const CHANGES = [
  ["a write", (size: number) => `(Box.prototype as any).size = () => ${size};`],
  ["Object.assign", (size: number) => `Object.assign(Box.prototype, { size: () => ${size} });`],
  [
    "Object.defineProperty",
    (size: number) => `Object.defineProperty(Box.prototype, "size", { value: () => ${size} });`,
  ],
  [
    "Reflect.defineProperty",
    (size: number) => `Reflect.defineProperty(Box.prototype, "size", { value: () => ${size} });`,
  ],
  [
    "a getter",
    (size: number) => `Object.defineProperty(Box.prototype, "size", { get: () => () => ${size} });`,
  ],
  [
    "Object.setPrototypeOf",
    (size: number) => `Object.setPrototypeOf(Box.prototype, { size: () => ${size} });`,
  ],
] as const;

let directory = "";

beforeAll(() => {
  directory = mkdtempSync(join(tmpdir(), "class-changes-"));
});

afterAll(() => rmSync(directory, { recursive: true }));

const prove = (code: string, options: readonly string[] = []) =>
  new Promise<{ status: unknown; output: string }>((resolve) => {
    const folder = mkdtempSync(join(directory, "run-"));
    writeFileSync(join(folder, "main.ts"), `import { TLA } from "tla";\n${code}\n`);
    execFile(
      process.execPath,
      [DIST_CLI, "tlapm", ...options, "--cache-dir", join(folder, "cache"), "main.ts"],
      { cwd: folder },
      (error, stdout, stderr) =>
        resolve({ status: error === null ? 0 : error.code, output: `${stdout}${stderr}` }),
    );
  });

describe("a claim that calls a method that the program changes", () => {
  it.each([
    ...CHANGES.filter((change) => change[0] !== "Object.setPrototypeOf").map((change) => [
      `an exported step replaces with ${change[0]}`,
      `${BOX}\nexport const swap = () => { ${change[1](5)} };\n${IS_SAFE}`,
    ]),
    ...CHANGES.map((change) => [`its own setup adds with ${change[0]}`, getSetup(change[1](5))]),
    [
      "a step replaces with another prototype",
      `class Box {}
Object.setPrototypeOf(Box.prototype, { size: () => 1 });
export const swap = () => { Object.setPrototypeOf(Box.prototype, { size: () => 5 }); };
${IS_SAFE}`,
    ],
    [
      "a step uncovers in the base class",
      `class Base { size() { return 5; } }
class Box extends Base { override size() { return 1; } }
export const swap = () => { delete (Box.prototype as any).size; };
${IS_SAFE}`,
    ],
    [
      "a step replaces in an exported class",
      `export ${BOX}\nexport const swap = () => { Box.prototype.size = () => 5; };\n${IS_SAFE}`,
    ],
    [
      "a method of another class replaces",
      `${BOX}\nexport class Api { static run() { Box.prototype.size = () => 5; } }\n${IS_SAFE}`,
    ],
    [
      "a step replaces on the class itself",
      `class Box { static size() { return 1; } }\nexport const swap = () => { Box.size = () => 5; };\n${IS_STATIC_SAFE}`,
    ],
    [
      "a step defines on the class itself",
      `class Box { static size() { return 1; } }
export const swap = () => { Object.defineProperty(Box, "size", { value: () => 5 }); };
${IS_STATIC_SAFE}`,
    ],
    [
      "a step replaces after its setup",
      `${LAZY}const setup = () => {
  if (isReady) return;
  isReady = true;
  Object.defineProperty(Box.prototype, "size", { value: () => 1, writable: true });
};
export const swap = () => { setup(); (Box.prototype as any).size = () => 5; };
export const isSafe = TLA.forall((step: 0 | 1) => { setup(); return (new Box() as any).size() + step < 3; });`,
    ],
    [
      "a contract reads",
      `${BOX}
export const swap = () => { Box.prototype.size = () => 5; };
export const read = () => new Box().size();
TLA.contract(read, ({ exit }) => exit.ok && exit.value === 1);`,
    ],
    ["a constructor adds on first use", getMaker(5, "Num(1).size() + step < 3")],
  ])("fails when %s", async (_title, code) => {
    const result = await prove(code, ["--stretch", "0.1"]);
    expect(result.output).toMatch(/obligations? failed/);
    expect(result.status).toBe(3);
  });

  it("fails when a step replaces a value on the prototype", async () => {
    const result = await prove(
      `class Box {}
(Box.prototype as any).kind = 1;
export const swap = () => { (Box.prototype as any).kind = 5; };
export const isSafe = TLA.forall((step: 0 | 1) => (new Box() as any).kind + step < 3);`,
      ["--stretch", "0.1"],
    );
    expect(result.status).toBe(3);
  });

  it.each([
    ...CHANGES.map((change) => [`adds with ${change[0]}`, getSetup(change[1](1))]),
    ...CHANGES.map((change) => [
      `adds with ${change[0]} while it loads`,
      `${LAZY}${change[1](1)}\n${IS_SAFE}`,
    ]),
    [
      "sets to a value",
      getSetup("(Box.prototype as any).kind = 1;", "(new Box() as any).kind + step < 3"),
    ],
    ["freezes", getSetup("Object.freeze(Box.prototype);", "new Box().value + step < 3")],
    [
      "adds in a constructor",
      `let isReady = false;
class Box {
  constructor() {
    if (isReady) return;
    isReady = true;
    Object.defineProperty(Box.prototype, "size", { value: () => 1 });
  }
}
${IS_SAFE}`,
    ],
    [
      "adds once for each prototype",
      `const ready = new WeakSet<object>();
class Box {
  constructor() {
    const home = Object.getPrototypeOf(this);
    if (ready.has(home)) return;
    ready.add(home);
    Object.defineProperty(home, "size", { value: () => 1, configurable: true });
  }
}
${IS_SAFE}`,
    ],
    [
      "adds to a function on first use",
      `function Box(this: any) { if (Box.prototype.size === undefined) Box.prototype.size = () => 1; }
export const isSafe = TLA.forall((step: 0 | 1) => new (Box as any)().size() + step < 3);`,
    ],
    [
      "adds to a class that the law makes",
      `const make = () => {
  class Box {}
  Object.defineProperty(Box.prototype, "size", { value: () => 1 });
  return new Box() as any;
};
export const isSafe = TLA.forall((step: 0 | 1) => make().size() + step < 3);`,
    ],
    [
      "replaces and puts back",
      `${BOX}
export const isSafe = TLA.forall((step: 0 | 1) => {
  const old = Box.prototype.size;
  Box.prototype.size = () => 0;
  const seen = new Box().size();
  Box.prototype.size = old;
  return seen === 0 && new Box().size() + step < 3;
});`,
    ],
    [
      "replaces from the method itself",
      `class Box { static size() { Box.size = () => 1; return 1; } }
export const isSafe = TLA.forall((step: 0 | 1) => Box.size() + Box.size() + step < 4);`,
    ],
    [
      "names an error with",
      `class Fault extends Error {}
const fail = () => { Fault.prototype.name = "Fault"; return new Fault("a"); };
export const isSafe = TLA.forall((step: 0 | 1) => fail().name === "Fault" && step < 2);`,
    ],
    [
      "adds in a step",
      `${LAZY}let last = 0;
export const run = () => {
  if (!isReady) {
    isReady = true;
    Object.defineProperty(Box.prototype, "size", { value: () => 1 });
  }
  last = (new Box() as any).size();
};
TLA.invariant(() => last < 2);`,
    ],
    ["builds as zod does, and calls", getMaker(1, "Num(1).size() + step < 3")],
    ["builds as zod does, and makes with new", getMaker(1, "new Num(1).size() + step < 3")],
    ["builds as zod does, and reads", getMaker(1, "Num(1).def + step < 3")],
    ["builds as zod does while it loads", getMaker(1, "made.size() + step < 3")],
    [
      "builds as zod does, and tests with instanceof",
      getMaker(
        1,
        "made instanceof Num && step < 2",
        "Object.defineProperty(Made, Symbol.hasInstance, { value: (value: any) => value?.def === 1 });",
      ),
    ],
  ])("proves a law on a class that the program %s", async (_title, code) => {
    const result = await prove(code);
    expect(result.output).toMatch(/All \d+ obligations? proved/);
    expect(result.status).toBe(0);
  });
});

describe("a claim on state beside code that tla-ts can't run", () => {
  const INNER = "class Inner { touch() { return 1; } }";
  const EVIL = "export const evil = async () => { new Inner().touch(); };";

  it.each([
    [
      "a method that a step replaces",
      "export class Api { async wait() { return 1; } touch() { return 1; } }",
      "export const setup = () => { Api.prototype.touch = () => { count = 5; return 1; }; };",
    ],
    [
      "a static method that a step replaces",
      "export class Api { static touch() { return 1; } async wait() { return 1; } }",
      "export const setup = () => { Api.touch = () => { count = 5; return 1; }; };",
    ],
    [
      "a getter that a step replaces",
      "export class Api { get size() { return 1; } async wait() { return 1; } }",
      `export const setup = () => { Object.defineProperty(Api.prototype, "size", { get: () => { count = 5; return 1; } }); };`,
    ],
    [
      "a prototype that a step replaces",
      "class Base { touch() { return 1; } }\nexport class Api extends Base { async wait() { return 1; } }",
      "export const setup = () => { Object.setPrototypeOf(Api.prototype, { touch: () => { count = 5; return 1; } }); };",
    ],
    [
      "a method of a base class that a step replaces",
      "class Base { touch() { return 1; } }\nexport class Api extends Base { async wait() { return 1; } }",
      "export const setup = () => { Base.prototype.touch = () => { count = 5; return 1; }; };",
    ],
    [
      "a method that a later export replaces",
      `${INNER}\n${EVIL}`,
      "export const setup = () => { Inner.prototype.touch = () => { count = 5; return 1; }; };",
    ],
    [
      "a method that a step replaces with a function of the module",
      `const reset = () => { count = 5; return 1; };\n${INNER}\n${EVIL}`,
      "export const setup = () => { Inner.prototype.touch = reset; };",
    ],
    [
      "a method that a step replaces with a bound function",
      `const reset = () => { count = 5; return 1; };\n${INNER}\n${EVIL}`,
      "export const setup = () => { Inner.prototype.touch = reset.bind(undefined); };",
    ],
    [
      "a method that a step replaces with a method of another class",
      `class Other { raise() { count = 5; return 1; } }\n${INNER}\n${EVIL}`,
      "export const setup = () => { Inner.prototype.touch = Other.prototype.raise; };",
    ],
    [
      "a method that a step replaces through a helper",
      `const install = (home: any, key: string, added: unknown) => { home[key] = added; };\n${INNER}\n${EVIL}`,
      `export const setup = () => { install(Inner.prototype, "touch", () => { count = 5; return 1; }); };`,
    ],
    [
      "a method that a step replaces in a loop",
      `const tools = { touch: () => { count = 5; return 1; } };\n${INNER}\n${EVIL}`,
      `export const setup = () => { for (const key of ["touch"] as const) Inner.prototype[key] = tools[key]; };`,
    ],
    [
      "a method that a step replaces with what a later step fills in",
      `const tools: any = {};\n${INNER}\n${EVIL}`,
      `export const setup = () => { Object.assign(Inner.prototype, tools); };
export const fill = () => { tools.touch = () => { count = 5; return 1; }; };`,
    ],
    [
      "a method that a step replaces before it throws",
      `${INNER}\n${EVIL}`,
      `export const setup = () => { Inner.prototype.touch = () => { count = 5; return 1; }; throw new Error("set"); };`,
    ],
  ])("is refused when that code may call %s", async (_title, classes, setup) => {
    const result = await prove(`let count = 0;
${classes}
${setup}
export const isSmall = TLA.forall((step: 0 | 1) => count + step < 2);`);
    expect(result.output).toContain("leaves count alone");
    expect(result.status).toBe(255);
  });
});

describe("a static field whose name isn't a plain identifier", () => {
  const QUOTED = 'class Tool { static "count" = 0; }';
  const IS_SMALL = 'export const isSmall = TLA.forall((step: 0 | 1) => Tool["count"] + step < 2);';

  it.each([
    ["an assignment", 'Tool["count"] = 5;'],
    ["an increment", 'Tool["count"]++;'],
    ["a compound assignment", 'Tool["count"] += 5;'],
    ["a delete", 'delete (Tool as any)["count"];'],
    ["an array pattern", '[Tool["count"]] = [5];'],
    ["an object pattern", '({ size: Tool["count"] } = { size: 5 });'],
    ["a for…of loop", 'for (Tool["count"] of [5]) continue;'],
    ["an unknown key", '(Tool as any)[String("count")] = 5;'],
    ["Object.assign", "Object.assign(Tool, { count: 5 });"],
    ["Reflect.set", 'Reflect.set(Tool, "count", 5);'],
    ["Object.defineProperty", 'Object.defineProperty(Tool, "count", { value: 5 });'],
  ])("is state that %s in code that tla-ts can't run may change", async (_title, write) => {
    const result = await prove(`${QUOTED}
export const evil = async () => { ${write} };
${IS_SMALL}`);
    expect(result.output).toContain(`can't prove that evil leaves "count" alone`);
    expect(result.status).toBe(255);
  });

  it.each([
    [
      "a private name",
      "#count",
      `class Tool {
  static #count = 0;
  static raise() { Tool.#count = 5; }
  static read() { return Tool.#count; }
}
export const evil = async () => { Tool.raise(); };
export const isSmall = TLA.forall((step: 0 | 1) => Tool.read() + step < 2);`,
    ],
    [
      "a computed name",
      '["count"]',
      `class Tool { static ["count"] = 0; }
export const evil = async () => { Tool["count"] = 5; };
${IS_SMALL}`,
    ],
    [
      "a number",
      "0",
      `class Tool { static 0 = 0; }
export const evil = async () => { Tool[0] = 5; };
export const isSmall = TLA.forall((step: 0 | 1) => Tool[0] + step < 2);`,
    ],
    [
      "a name in a class expression",
      '"count"',
      `const Tool = class { static "count" = 0; };
export const evil = async () => { Tool["count"] = 5; };
${IS_SMALL}`,
    ],
    [
      "a name that a subclass writes",
      '"count"',
      `${QUOTED}
class Sub extends Tool {}
export const evil = async () => { Object.getPrototypeOf(Sub)["count"] = 5; };
${IS_SMALL}`,
    ],
  ])("is state when the field has %s", async (_title, name, code) => {
    const result = await prove(code);
    expect(result.output).toContain(`can't prove that evil leaves ${name} alone`);
    expect(result.status).toBe(255);
  });

  it("is state that a contract reads", async () => {
    const result = await prove(`${QUOTED}
export const evil = async () => { Tool["count"] = 5; };
export const run = () => Tool["count"];
TLA.contract(run, ({ exit }) => exit.ok && exit.value === 0);`);
    expect(result.output).toContain(`can't prove that evil leaves "count" alone`);
    expect(result.status).toBe(255);
  });

  it("proves beside code that doesn't name the class", async () => {
    const result = await prove(`${QUOTED}
export const wait = async (step: number) => step + 1;
${IS_SMALL}`);
    expect(result.output).toMatch(/All \d+ obligations? proved/);
    expect(result.status).toBe(0);
  });
});
