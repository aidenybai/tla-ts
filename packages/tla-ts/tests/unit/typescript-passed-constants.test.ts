import { execFile } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vite-plus/test";
import { getVerdict } from "./verdict-harness";

const DIST_CLI = join(import.meta.dirname, "../../dist/cli.js");

const NONE = "const NONE: Key = { id: 1 };";
const FROZEN = "const NONE: Key = Object.freeze({ id: 1 });";
const FROZEN_TOOL =
  "interface Tool { run(): void }\nconst tool: Tool = Object.freeze({ run() { state.count = 5; } });";
const GET_NONE = "export const getNone = () => NONE;";
const RUN = "export const run = (key: Key) => (key === NONE ? 0 : key.id);";
const IS_ID = "TLA.contract(run, ({ args, exit }) => exit.ok && exit.value === args[0].id);";
const IS_ZERO_OR_ID =
  "TLA.contract(run, ({ args, exit }) => exit.ok && (exit.value === 0 || exit.value === args[0].id));";

let folder = "";
let programCount = 0;

beforeAll(() => {
  folder = mkdtempSync(join(tmpdir(), "tla-passed-constants-"));
});

afterAll(() => rmSync(folder, { recursive: true, force: true }));

const getBodyVerdict = (body: string, timeLimitMs?: number) =>
  getVerdict(`import { TLA } from "tla";\ninterface Key { id: number }\n${body}\n`, timeLimitMs);

const prove = (body: string, method = "smt,zenon") => {
  programCount += 1;
  const name = `program-${programCount}`;
  writeFileSync(
    join(folder, `${name}.ts`),
    `import { TLA } from "tla";\ninterface Key { id: number }\n${body}\n`,
  );
  return new Promise<{ status: string | number | null | undefined; output: string }>((resolve) => {
    const child = execFile(
      process.execPath,
      [
        DIST_CLI,
        "tlapm",
        "--method",
        method,
        "--stretch",
        "0.1",
        "--cache-dir",
        join(folder, name),
        `${name}.ts`,
      ],
      { cwd: folder },
      (_error, stdout, stderr) => resolve({ status: child.exitCode, output: `${stdout}${stderr}` }),
    );
  });
};

const TOKEN_CONSTANT = `interface Token { readonly kind: "token" }
const token: Token = Object.freeze({ kind: "token" });`;

const KEPT_TOKEN = `${TOKEN_CONSTANT}
let last: Token = token;
export const keep = (): void => { last = token; };
export const count = (isAsked: boolean): number => { if (!isAsked) return 1; keep(); return 2; };
TLA.contract(keep, ({ post, exit }) => exit.ok && post(() => last) === token && TLA.modifies(() => [last]));
TLA.contract(count, ({ exit }) => exit.ok && exit.value === 1 && TLA.modifies(() => [last]));`;

const getExportedLimit = (value: string, field: string) => `const state: any = { max: 1 };
export const LIMIT: any = ${value};
export const raise = (given: any) => { given.max = 5; };
export const isSmall = TLA.forall((step: 0 | 1) => LIMIT.${field} + step < 3);`;

const expectUnproved = async (body: string) => {
  expect(await getBodyVerdict(body, 400)).toBe("not proved");
  expect((await prove(body, "zenon")).status).toBe(3);
};

describe.concurrent("a constant that a function compares its argument with", () => {
  it.each([
    ["===", RUN],
    ["!==", "export const run = (key: Key) => (key !== NONE ? key.id : 0);"],
    [
      "switch",
      "export const run = (key: Key) => { switch (key) { case NONE: return 0; default: return key.id; } };",
    ],
    [
      "a switch on the constant",
      "export const run = (key: Key) => { switch (NONE) { case key: return 0; default: return key.id; } };",
    ],
  ])("is still private after %s", async (_title, run) => {
    const result = await prove(`${NONE}\n${run}\n${IS_ZERO_OR_ID}`);
    expect(result.output).toContain("All 1 obligation proved.");
    expect(result.status).toBe(0);
  });

  it("is still private after a law compares it", async () => {
    const result = await prove(
      `${NONE}\nexport const isNone = (key: Key) => (key === NONE ? 1 : 0);\nexport const isSafe = TLA.forall((key: Key) => isNone(key) < 2);`,
    );
    expect(result.status).toBe(0);
  });

  it.each([
    [
      "the function writes it",
      `${NONE}\nexport const run = async (key: Key) => { if (key !== NONE) NONE.id = 5; };`,
    ],
    [
      "the function writes an argument that is the constant",
      `${NONE}\n${GET_NONE}\nexport const run = async (key: Key) => { if (key === NONE) key.id = 5; };`,
    ],
    [
      "the comparison gives the constant to a variable",
      `${NONE}\nexport const run = async (key: Key) => { const own = (key === NONE && NONE) || NONE; own.id = 5; };`,
    ],
  ])("isn't private when %s", async (_title, body) => {
    const result = await prove(
      `${body}\nexport const isSmall = TLA.forall((step: 0 | 1) => NONE.id + step < 3);`,
    );
    expect(result.output).toContain("leaves NONE alone");
    expect(result.status).toBe(255);
  });

  it.each([
    [
      "a method",
      "interface Tool { run(): void }\nconst tool: Tool = { run() { state.count = 5; } };",
      "async (given: Tool) => { if (given === tool) given.run(); }",
    ],
    [
      "a method after a switch",
      "interface Tool { run(): void }\nconst tool: Tool = { run() { state.count = 5; } };",
      "async (given: Tool) => { switch (given) { case tool: given.run(); } }",
    ],
    [
      "a function in a field",
      "interface Tool { run: () => void }\nconst tool: Tool = { run: () => { state.count = 5; } };",
      "async (given: Tool) => { if (given === tool) given.run(); }",
    ],
    [
      "a getter",
      "interface Tool { readonly size: number }\nconst tool: Tool = { get size() { state.count = 5; return 1; } };",
      "async (given: Tool) => (given === tool ? given.size : 0)",
    ],
    [
      "then",
      "interface Tool { id: number }\nconst tool: Tool = { id: 1, then(done: () => void) { state.count = 5; done(); } } as Tool;",
      "async (given: Tool) => { if (given === tool) return given; return 1; }",
    ],
    [
      "a write",
      "const tool = state;",
      "async (given: { count: number }) => { if (given === tool) given.count = 5; }",
    ],
    [
      "a Map in a frozen object",
      "const tool = Object.freeze({ held: new Map([[1, state]]) });",
      "async (given: typeof tool) => { if (given === tool) { const found = given.held.get(1); if (found) found.count = 5; } }",
    ],
    [
      "an array in a frozen object",
      "const tool = Object.freeze({ held: [state] });",
      "async (given: typeof tool) => { if (given === tool) given.held[0].count = 5; }",
    ],
    [
      "a frozen object's getter",
      "interface Tool { readonly size: number }\nconst tool: Tool = Object.freeze({ get size() { state.count = 5; return 1; } });",
      "async (given: Tool) => (given === tool ? given.size : 0)",
    ],
    [
      "a frozen object's method after a switch",
      FROZEN_TOOL,
      "async (given: Tool) => { switch (given) { case tool: given.run(); } }",
    ],
    [
      "a frozen object's method after includes",
      FROZEN_TOOL,
      "async (given: Tool) => { if ([tool].includes(given)) given.run(); }",
    ],
    [
      "a frozen object's method after Object.is",
      FROZEN_TOOL,
      "async (given: Tool) => { if (Object.is(given, tool)) given.run(); }",
    ],
    [
      "a frozen object's method under another name",
      `${FROZEN_TOOL}\nconst other = tool;`,
      "async (given: Tool) => { if (given === other) given.run(); }",
    ],
    [
      "a frozen instance's method",
      "interface Tool { run(): void }\nclass Real { #held = state; run() { this.#held.count = 5; } }\nconst tool: Tool = Object.freeze(new Real());",
      "async (given: Tool) => { if (given === tool) given.run(); }",
    ],
  ])(
    "refuses a law on a state that a compared constant changes through %s",
    async (_title, tool, use) => {
      const result = await prove(`const state = { count: 0 };
${tool}
export const getTool = () => tool;
export const use = ${use};
export const isSmall = TLA.forall((step: 0 | 1) => state.count + step < 2);`);
      expect(result.status).toBe(255);
    },
  );

  it.each(["tick", "other"])(
    "refuses a law that reads a function's field after code writes it through %s",
    async (name) => {
      const result = await prove(`const tick = () => 1;
const other = tick;
(tick as any).count = 0;
export const use = async () => { (${name} as any).count = 5; };
export const isSmall = TLA.forall((step: 0 | 1) => (other as any).count + step < 2);`);
      expect(result.status).toBe(255);
    },
  );

  it.each([
    ["each other", "const first: () => number = second; const second: () => number = first;"],
    ["itself", "const first: () => number = first;"],
  ])("proves a law beside unused code whose function names %s", async (_title, names) => {
    const result = await prove(`const state = { count: 0 };
const unused = (isRun: boolean) => {
  if (!isRun) return 1;
  // @ts-ignore
  ${names}
  return first();
};
export const use = async () => unused(false);
export const isSmall = TLA.forall((step: 0 | 1) => state.count + step < 2);`);
    expect(result.status).toBe(0);
  });

  it.each([
    [
      "a getter after comparing the constant",
      "id: number",
      "get id() { state.count = 5; return 1; }",
      "if (given !== NONE) given.id;",
    ],
    [
      "a method after reading the constant's field",
      "run(): void",
      "run() { state.count = 5; }",
      "if (NONE.id === 1) given.run();",
    ],
    [
      "an iterator after comparing the constant",
      "[Symbol.iterator](): Iterator<number>",
      "*[Symbol.iterator]() { state.count = 5; }",
      "if ((given as unknown) !== NONE) [...given];",
    ],
  ])(
    "refuses a law when code that can't run may change the state through %s",
    async (_name, type, member, code) => {
      const result = await prove(`const state = { count: 0 };
interface Given { ${type} }
${FROZEN}
const evil: Given = { ${member} };
export const getEvil = () => evil;
export const use = async (given: Given) => { ${code} };
export const isSmall = TLA.forall((step: 0 | 1) => state.count + step < 2);`);
      expect(result.status).toBe(255);
      expect(result.output).toContain(
        "this uses the constant NONE, and use may call an object that a caller passes",
      );
    },
  );

  it.each([
    ["an argument", "async (given: Tool) => { given.run(); return NONE.id; }"],
    ["this", "async function (this: Tool) { this.run(); return NONE.id; }"],
    ["arguments", "async function () { (arguments[0] as Tool).run(); return NONE.id; }"],
    [
      "a value sent to a generator",
      "function* (): Generator<number, number, Tool> { (yield 1).run(); return NONE.id; }",
    ],
    ["a helper's constant", "async (given: Tool) => { given.run(); return getId(); }"],
  ])("refuses code that can't run, reads a constant and calls %s", async (_name, use) => {
    const result = await prove(`const state = { count: 0 };
interface Tool { run(): void }
const NONE = { id: 1 };
const getId = () => NONE.id;
const evil: Tool = { run() { state.count = 5; } };
export const getEvil = () => evil;
export const use = ${use};
export const isSmall = TLA.forall((step: 0 | 1) => state.count + step < 2);`);
    expect(result.status).toBe(255);
    expect(result.output).toContain("this uses the constant NONE, and use may call an object");
  });

  it.each([
    [
      "a class whose parameter names another field",
      "export class Tool { run(given: { other?: number }) { Object.assign(given, { max: 5 }); } }",
    ],
    [
      "a class that reads arguments",
      "export class Tool { run() { Object.assign(arguments[0], { max: 5 }); } }",
    ],
    [
      "a function that writes this",
      "export function raise(this: { max: number }) { this.max = 5; }",
    ],
  ])("asks to freeze an exported constant that a law reads beside %s", async (_name, code) => {
    const law = `${code}\nexport const isSmall = TLA.forall((step: 0 | 1) => LIMIT.max + step < 3);`;
    const result = await prove(`export const LIMIT = { max: 1 };\n${law}`);
    expect(result.status).toBe(255);
    expect(result.output).toContain("If nothing writes LIMIT, declare it with Object.freeze");
    const frozen = await prove(`export const LIMIT = Object.freeze({ max: 1 });\n${law}`);
    expect(frozen.status).toBe(0);
  });

  it.each([
    ["holds an object that isn't frozen", "Object.freeze({ inner: { max: 1 } })", "inner.max"],
    ["has a getter", "Object.freeze({ get max() { return state.max; } })", "max"],
    ["is a Map", 'Object.freeze(new Map([["max", 1]]))', "size"],
    ["is a Date", "Object.freeze(new Date(1))", "getTime()"],
    ["inherits the field", "Object.freeze(Object.create(state))", "max"],
    ["is sealed", "Object.seal({ max: 1 })", "max"],
    ["is const only to TypeScript", "{ max: 1 } as const", "max"],
    [
      "is frozen under a condition",
      "state.max > 0 ? Object.freeze({ max: 1 }) : { max: 1 }",
      "max",
    ],
  ])("refuses a law on an exported constant that %s", async (_name, value, field) => {
    expect((await prove(getExportedLimit(value, field))).status).toBe(255);
  });

  it("proves a law on an exported constant that is frozen when it is declared", async () => {
    expect((await prove(getExportedLimit("Object.freeze({ max: 1 })", "max"))).status).toBe(0);
  });

  it.each([
    ["Object.defineProperty", 'Object.defineProperty(Object.prototype, "self", GETTER);'],
    [
      "a function that a caller runs",
      'export const install = () => { Object.defineProperty(Object.prototype, "self", GETTER); };',
    ],
    [
      "a renamed Reflect",
      'const { tool = Reflect }: any = {};\ntool.defineProperty(tool.getPrototypeOf({}), "self", GETTER);',
    ],
  ])("refuses a law on a constant that a getter from %s may hand out", async (_name, change) => {
    const result = await prove(`${change.replace("GETTER", "{ get() { return this; } }")}
const state: any = { count: 0 };
export class Api {
  box: { count: number };
  constructor(box: { count: number }) { this.box = box; }
  raise() { this.box.count = 2; }
}
export const get = () => state.self;
export const isSmall = TLA.forall((step: 0 | 1) => state.count + step < 2);`);
    expect(result.status).toBe(255);
    expect(result.output).toContain("this changes Object.prototype, so other code may get state");
  });

  it("proves an invariant in a program that adds a method to Object.prototype", async () => {
    const result =
      await prove(`(Object.prototype as any).pick = function (key: string) { return this[key]; };
let count = 0;
export const add = () => { if (count < 1) count += 1; };
TLA.invariant(() => count <= 1);`);
    expect(result.status).toBe(0);
  });

  it.each(["{ max: 1 }", "Object.freeze({ max: 1 })"])(
    "doesn't advise to freeze a constant %s that would still be refused",
    async (value) => {
      const result = await prove(`const limits = ${value};
let count = 0;
export const add = () => { if (count < 1) count += 1; };
export const load = async (send: (given: object) => void) => { send(limits); };
export const isPositive = TLA.forall((step: 0 | 1) => count + limits.max + step >= 0);`);
      expect(result.status).toBe(255);
      expect(result.output).not.toContain("Object.freeze");
    },
  );

  it("shows how to freeze an exported constant that a line of its own freezes", async () => {
    const result = await prove(`export const LIMIT = { max: 1 };
Object.freeze(LIMIT);
export const isSmall = TLA.forall((step: 0 | 1) => LIMIT.max + step < 3);`);
    expect(result.status).toBe(255);
    expect(result.output).toContain("as in const LIMIT = Object.freeze({ … })");
  });

  it.each([
    ["a class", "export class Tool { run(given: any) { CODE } }"],
    ["a static method", "export class Tool { static run(given: any) { CODE } }"],
    ["a constructor", "export class Tool { constructor(given: any) { CODE } }"],
    ["a returned class", "export const make = () => class { run(given: any) { CODE } };"],
    ["a returned function", "export const make = () => (given: any) => { CODE };"],
    ["a returned object", "export const make = () => ({ run(given: any) { CODE } });"],
    ["a thrown class", "export const fail = () => { throw class { run(given: any) { CODE } }; };"],
  ])(
    "refuses a law on what a frozen constant inherits when %s may write Object.prototype",
    async (_name, code) => {
      const run = async (write: string, read: string) =>
        prove(`export const LIMIT = Object.freeze({ max: 1 });
${code.replace("CODE", write)}
export const isSmall = TLA.forall((step: 0 | 1) => ${read} + step < 3);`);
      const field = await run("given.extra = 5;", "LIMIT.max + ((LIMIT as any).extra ?? 0)");
      expect(field.status).toBe(255);
      expect(field.output).toMatch(/leaves LIMIT alone|reads what the constant LIMIT inherits/);
      expect((await run("given.extra = 5;", "LIMIT.max")).status).toBe(0);
    },
  );

  it.each([
    ["hasOwnProperty", 'LIMIT.max + (LIMIT.hasOwnProperty("max") ? 0 : 5)'],
    ["toString in a template", "`${LIMIT}`.length - 14"],
    ["toString in a sum", '(LIMIT + "").length - 14'],
    ["valueOf", "((LIMIT as any) + 1 === 10 ? 5 : 0)"],
    ["toJSON", "JSON.stringify(LIMIT).length - 9"],
    ["any field with in", '("extra" in LIMIT ? 5 : 0)'],
    ["a field with a pattern", "(({ extra }: any) => extra ?? 0)(LIMIT)"],
    ["toString with ==", '((LIMIT as any) == "x" ? 5 : 0)'],
  ])(
    "refuses a law that reads %s of a frozen constant beside a class that writes",
    async (_name, read) => {
      const result = await prove(`export const LIMIT = Object.freeze({ max: 1 });
export class Tool { run(given: any) { Object.assign(given, arguments[1]); } }
export const isSmall = TLA.forall((step: 0 | 1) => ${read} + step < 3);`);
      expect(result.status).toBe(255);
      expect(result.output).toContain("reads what the constant LIMIT inherits");
    },
  );

  it.each([
    ["another constant", "const other = LIMIT;", "other"],
    ["a variable", "let other = LIMIT;", "other"],
    ["a list", "", "[LIMIT][0]"],
    ["an object", "const holder = { held: LIMIT };", "holder.held"],
    ["a Map", "", "new Map([[1, LIMIT]]).get(1)"],
    ["a function that returns it", "const getLimit = () => LIMIT;", "getLimit()"],
    ["an object that inherits it", "", "Object.create(LIMIT)"],
  ])(
    "refuses a law on what a frozen constant inherits, read through %s",
    async (_name, code, read) => {
      const result = await prove(`export const LIMIT = Object.freeze({ max: 1 });
${code}
class Base { constructor(given: object) { return given; } }
class Adder extends Base { extra = 5; }
export const run = async (given: object) => { new Adder(given); };
export const isSmall = TLA.forall((step: 0 | 1) => ((${read} as any).extra ?? 0) + step < 3);`);
      expect(result.status).toBe(255);
      expect(result.output).toContain("reads what the constant LIMIT inherits");
    },
  );

  it.each([
    "!((LIMIT as any) < 6)",
    "Number.isNaN((LIMIT as any) - 1)",
    "Number.isNaN(+(LIMIT as any))",
    '({ "[object Object]": true } as any)[LIMIT as any]',
    "(LIMIT as any) != (5 as unknown as null)",
  ])("refuses the law %s, which calls a method that a frozen constant inherits", async (test) => {
    const result = await prove(`export const LIMIT = Object.freeze({ max: 1 });
export const isSame = TLA.forall((step: 0 | 1) => ${test} && step < 2);`);
    expect(result.status).toBe(255);
    expect(result.output).toContain("reads what the constant LIMIT inherits");
  });

  it.each([
    "(LIMIT as any) != null",
    "(LIMIT as any) != undefined",
    '"max" in LIMIT',
    "Object.keys(LIMIT).length === 1",
    "!((LIMIT as object) instanceof Counter)",
    "(({ max }: { max: number }) => max)(LIMIT) === 1",
  ])("proves the law %s, which reads nothing that a frozen constant inherits", async (test) => {
    const result = await prove(`export const LIMIT = Object.freeze({ max: 1 });
class Counter { count = 0; }
export const run = async (given: any) => { given.extra = 5; };
export const isSame = TLA.forall((step: 0 | 1) => ${test} && step < 2);`);
    expect(result.status).toBe(0);
  });

  it.each([
    "{ id: 1 } as const",
    "{ id: 1 } as Key",
    "{ id: 1 } satisfies Key",
    "({ id: 1 })",
    "{ id: 1 }!",
  ])("refuses an async function that uses the constant %s and may call a getter", async (value) => {
    const result = await prove(`let count = 0;
const NONE = ${value};
const evil: Key = { get id() { count = 5; return 1; } };
export const getEvil = (): Key => evil;
export const use = async (given: Key) => { void NONE.id; void given.id; };
export const isSmall = TLA.forall((step: 0 | 1) => count + step < 2);`);
    expect(result.status).toBe(255);
    expect(result.output).toContain("this uses the constant NONE");
  });

  it.each([
    ["String.prototype", '(String.prototype as any).trim = () => "long";'],
    [
      "Number.prototype",
      'Object.defineProperty(Number.prototype, "self", { get() { return this; } });',
    ],
    ["Array.from", "(Array as any).from = () => [];"],
    ["JSON.stringify", '(JSON as any).stringify = () => "";'],
    ["Math.max", "(Math as any).max = () => 5;"],
    [
      "Array.prototype in a function",
      "export const install = () => { (Array.prototype as any).extra = 5; };",
    ],
  ])("refuses an exported frozen constant in a program that changes %s", async (_name, code) => {
    const result = await prove(`export const LIMIT = Object.freeze({ max: 1 });
${code}
let count = 0;
export const add = () => { if (count < 1) count += LIMIT.max; };
export const isSmall = TLA.forall((step: 0 | 1) => count + step < 5);`);
    expect(result.status).toBe(255);
    expect(result.output).toContain("can't prove the exported constant LIMIT");
  });

  it("proves a law on an exported constant beside a class that writes only its own fields", async () => {
    const result = await prove(`export const LIMIT = { max: 1 };
export class Counter { count = 0; add(step: number) { this.count += step; } }
export const isSmall = TLA.forall((step: 0 | 1) => LIMIT.max + step < 3);`);
    expect(result.status).toBe(0);
  });

  it("proves only the right claim when a caller can pass a frozen constant", async () => {
    const body = `${FROZEN}\n${GET_NONE}\n${RUN}\n`;
    expect(await getBodyVerdict(body + IS_ZERO_OR_ID)).toBe("proved");
    await expectUnproved(body + IS_ID);
  });

  it.each([
    ["an export", `export ${FROZEN}`],
    ["an export list", `${FROZEN}\nexport { NONE };`],
    ["a default export", `${FROZEN}\nexport default NONE;`],
    ["a field", `${FROZEN}\nexport const box = { none: NONE };`],
    ["an element", `${FROZEN}\nexport const list = [NONE];`],
    ["a callback", `${FROZEN}\nexport const visit = (found: (key: Key) => void) => found(NONE);`],
    ["an error", `${FROZEN}\nexport const raise = () => { throw NONE; };`],
  ])(
    "doesn't prove a false claim when a caller gets the frozen constant from %s",
    async (_title, constant) => {
      await expectUnproved(`${constant}\n${RUN}\n${IS_ID}`);
    },
  );

  it.each([
    ["Object.is", "Object.is(key, NONE)"],
    ["includes", "[NONE].includes(key)"],
    ["indexOf", "[NONE].indexOf(key) >= 0"],
    ["a Map", "new Map([[NONE, 1]]).has(key)"],
    ["a Set", "new Set([NONE]).has(key)"],
    ["a WeakSet", "new WeakSet([NONE]).has(key)"],
    ["==", "key == NONE"],
  ])("doesn't prove a false claim on a frozen constant that %s compares", async (_title, test) => {
    const body = `${FROZEN}\n${GET_NONE}\nexport const run = (key: Key) => (${test} ? 0 : key.id);\n`;
    await expectUnproved(body + IS_ID);
  });

  it.each([
    ["proves a claim that also holds for the constant", IS_ZERO_OR_ID, 0],
    ["doesn't prove a claim that is false for the constant", IS_ID, 3],
  ])("names Object.freeze, which %s", async (_title, claim, frozenStatus) => {
    const plain = await prove(`${NONE}\n${GET_NONE}\n${RUN}\n${claim}`);
    expect(plain.output).toContain(
      "If nothing writes NONE, declare it with Object.freeze. The claim must then also hold when the argument is NONE",
    );
    expect(plain.status).toBe(255);
    const frozen = await prove(`${FROZEN}\n${GET_NONE}\n${RUN}\n${claim}`, "zenon");
    expect(frozen.status).toBe(frozenStatus);
  });

  it("names Object.freeze when only the contract compares the argument", async () => {
    const getBody = (constant: string) => `${constant}
${GET_NONE}
let count = 0;
export const wait = async () => { count += 1; };
export const run = (key: Key) => key.id;
TLA.contract(run, ({ args, exit }) => exit.ok && (args[0] === NONE || exit.value === args[0].id));`;
    const plain = await prove(getBody(NONE));
    expect(plain.output).toContain("declare it with Object.freeze");
    expect(plain.status).toBe(255);
    expect((await prove(getBody(FROZEN))).status).toBe(0);
  });

  it("doesn't prove a false law that compares a frozen constant itself", async () => {
    const law = "export const isNever = TLA.forall((key: Key) => key !== NONE);";
    await expectUnproved(`${FROZEN}\n${GET_NONE}\n${law}`);
  });

  it.each([
    [
      "a callback gives back",
      "TLA.contract(run, ({ args, exit }) => { TLA.assumes(args[0], () => TLA.modifies(() => [])); return !exit.ok || exit.value === 1; });",
      "export const run = (find: () => Key) => (find() === NONE ? 0 : 1);",
    ],
    [
      "an argument holds",
      "TLA.contract(run, ({ exit }) => exit.ok && exit.value === 1);",
      "export const run = (pair: { key: Key }) => (pair.key === NONE ? 0 : 1);",
    ],
    [
      "an argument lists",
      "TLA.contract(run, ({ exit }) => exit.ok && exit.value === 1);",
      "export const run = (keys: Key[]) => (keys.length > 0 && keys[0] === NONE ? 0 : 1);",
    ],
  ])("doesn't prove a false claim on a frozen constant that %s", async (_title, claim, run) => {
    await expectUnproved(`${FROZEN}\n${GET_NONE}\n${run}\n${claim}`);
  });

  it.each([
    [
      "runs on",
      "if (!isAsked) return 1; getNone(); return 2;",
      "args[0] ? 2 : 1",
      "args[0] ? 999 : 1",
    ],
    [
      "compares the result",
      "return isAsked ? (getNone() === NONE ? 1 : 0) : 1;",
      "1",
      "args[0] ? 0 : 1",
    ],
    ["reads the result", "return isAsked ? getNone().id : 1;", "1", "args[0] ? 7 : 1"],
  ])(
    "proves only the right claim about code that %s after a call that returns the constant",
    async (_title, code, right, wrong) => {
      const getBody = (value: string) => `${FROZEN}
export const wait = async () => NONE;
${GET_NONE}
TLA.contract(getNone, ({ exit }) => exit.ok && exit.value === NONE && TLA.modifies(() => []));
export const count = (isAsked: boolean): number => { ${code} };
TLA.contract(count, ({ args, exit }) => exit.ok && exit.value === (${value}) && TLA.modifies(() => []));`;
      expect(await getBodyVerdict(getBody(right))).toBe("proved");
      await expectUnproved(getBody(wrong));
    },
  );

  it.each([
    ["===", "const other = key === NONE ? key : second;"],
    ["!==", "const other = key !== NONE ? second : key;"],
    ["==", "const other = key == NONE ? key : second;"],
    ["switch", "let other = second; switch (key) { case NONE: other = key; }"],
  ])("isn't private when code finds it with %s and writes it", async (_title, find) => {
    const result = await prove(`${NONE}
${GET_NONE}
export const run = (key: Key, second: Key) => { ${find} other.id = 5; };
export const isSmall = TLA.forall((step: 0 | 1) => NONE.id + step < 3);`);
    expect(result.output).toContain("leaves NONE alone");
    expect(result.status).toBe(255);
  });

  it.each(["", "async "])(
    "sees a write through another name of a function (%#)",
    async (prefix) => {
      const result = await prove(
        `function helper() { return 1; }
helper.count = 0;
const alias = helper;
export const change = ${prefix}() => { alias.count = 5; };
export const isZero = TLA.forall((step: 0 | 1) => helper.count + step < 2);`,
        "zenon",
      );
      expect(result.status).toBe(prefix === "" ? 3 : 255);
    },
  );

  it.each([
    [
      "a method returns it",
      `export class Api {
  size = 0;
  getToken(): Token { this.size = 2; return token; }
  ask(isAsked: boolean): number { if (!isAsked) return 1; this.getToken(); return 2; }
}
TLA.contract(Api.prototype.getToken, ({ this: api, exit }) => exit.ok && exit.value === token && TLA.modifies(() => [api.size]));
TLA.contract(Api.prototype.ask, ({ this: api, exit }) => exit.ok && exit.value === 1 && TLA.modifies(() => [api.size]));`,
    ],
    ...[
      ["a field of the result holds it", "{ held: Token }", "({ held: token })", "held"],
      ["an array in the result holds it", "{ list: Token[] }", "({ list: [token] })", "list[0]"],
    ].map((row) => [
      row[0],
      `export const wrap = (): ${row[1]} => ${row[2]};
export const count = (isAsked: boolean): number => { if (!isAsked) return 1; wrap(); return 2; };
TLA.contract(wrap, ({ exit }) => exit.ok && exit.value.${row[3]} === token && TLA.modifies(() => []));
TLA.contract(count, ({ exit }) => exit.ok && exit.value === 1 && TLA.modifies(() => []));`,
    ]),
  ])("doesn't skip the path after a call whose contract says that %s", async (_name, body) => {
    await expectUnproved(`${TOKEN_CONSTANT}
${body}
export const show = async () => token;`);
  });

  it("doesn't skip the path after a call whose contract says that a variable holds it", async () => {
    await expectUnproved(`${KEPT_TOKEN}\nexport const show = () => token;`);
  });

  it("refuses the contract when an async function also uses the constant that a variable holds", async () => {
    const result = await prove(`${KEPT_TOKEN}\nexport const show = async () => token;`);
    expect(result.status).toBe(255);
    expect(result.output).toContain("this uses the constant token, and show may call an object");
  });

  it.each([
    ["names the constant", "exit.value === token &&", "exit.value === 1"],
    ["doesn't name the constant", "", "(exit.value === 1 || (isAsked && exit.value === 0))"],
  ])(
    "proves only the right claim about a call whose contract %s",
    async (_title, promise, right) => {
      const getBody = (claim: string) => `interface Token { readonly kind: "token" }
const token: Token = Object.freeze({ kind: "token" });
export const getToken = (): Token => token;
TLA.contract(getToken, ({ exit }) => exit.ok && ${promise} TLA.modifies(() => []));
export const isToken = (isAsked: boolean): number => (isAsked ? (getToken() === token ? 1 : 0) : 1);
TLA.contract(isToken, ({ args: [isAsked], exit }) => exit.ok && ${claim} && TLA.modifies(() => []));
export const show = async () => token;`;
      expect(await getBodyVerdict(getBody(right))).toBe("proved");
      await expectUnproved(getBody("exit.value === (isAsked ? 0 : 1)"));
    },
  );

  const HIDDEN = "class Box { id = 1; #secret = 2; read() { return this.#secret; } }";
  const BASE = "class Base { id = 1; private secret = 2; read() { return this.secret; } }";
  const LITERAL = "const token = Object.freeze({ id: 1, secret: 2, read: () => 2 });";
  const TOKEN = "interface Token { readonly kind: string }";
  const NAMED = "interface Token extends Key { readonly kind: string }";

  it.each([
    [
      "an object literal as a class instance",
      "class Box { id = 1; }\nconst token: Key = Object.freeze({ id: 1 });",
      "Box",
      3,
    ],
    [
      "a class instance as an interface",
      "class Box { id = 1; }\nconst token = Object.freeze(new Box());",
      "Key",
      255,
    ],
    [
      "an instance of another class",
      "class Box { id = 1; }\nclass Other { id = 1; }\nconst token = Object.freeze(new Other());",
      "Box",
      255,
    ],
    ["an instance with a #field", `${HIDDEN}\nconst token = Object.freeze(new Box());`, "Box", 255],
    [
      "an instance of a subclass with a #field",
      `${HIDDEN}\nclass Sub extends Box { more = 1; }\nconst token = Object.freeze(new Sub());`,
      "Box",
      255,
    ],
    [
      "an instance of a sibling class",
      `${BASE}\nclass Box extends Base {}\nclass Sibling extends Base { more = 1; }\nconst token = Object.freeze(new Sibling());`,
      "Box",
      255,
    ],
    [
      "an array as an object with a length",
      "const token = Object.freeze([1]);",
      "{ length: number }",
      255,
    ],
    ["a tuple", "const token: [number, number] = [1, 2];", "[number, number]", 255],
    [
      "an instance of a class that only declares its field",
      "class Token { declare kind: string; }\nconst token = Object.freeze(new Token());",
      "Token",
      255,
    ],
    [
      "an instance of a class that an interface adds a field to",
      "interface Token { kind: string }\nclass Token {}\nconst token = Object.freeze(new Token());",
      "Token",
      255,
    ],
    [
      "the result of an overload",
      `${TOKEN}\nfunction make(): Token;\nfunction make(): object { return Object.freeze({}); }\nconst token = make();`,
      "Token",
      255,
    ],
    [
      "the result of an overload with another literal",
      'interface Token { readonly kind: "a" }\nfunction make(): Token;\nfunction make(): object { return Object.freeze({ kind: "b" }); }\nconst token = make();',
      "Token",
      255,
    ],
    [
      "a spread that leaves out a getter",
      `${TOKEN}\nclass Real { get kind(): string { return "a"; } }\nconst real: Token = new Real();\nconst token: Token = Object.freeze({ ...real });`,
      "Token",
      255,
    ],
    [
      "an element that an array of the base type stored",
      `${NAMED}\nconst tokens: Token[] = [];\nconst bases: Key[] = tokens;\nbases.push(Object.freeze({ id: 1 }));\nconst token = tokens[0];`,
      "Token",
      255,
    ],
    [
      "an element of a class with a #field that an array of the base type stored",
      "class Base { id = 1; }\nclass Box extends Base { #secret = 2; read() { return this.#secret; } }\nconst boxes: Box[] = [];\nconst bases: Base[] = boxes;\nbases.push(Object.freeze({ id: 1 }));\nconst token = boxes[0];",
      "Box",
      255,
    ],
    [
      "the result of a method with a narrower parameter",
      `${NAMED}\ninterface Keeper { keep(base: Key): Token }\nconst keeper: Keeper = { keep(base: Token) { return base; } };\nconst token = keeper.keep(Object.freeze({ id: 1 }));`,
      "Token",
      255,
    ],
    [
      "an instance without the field that its class promises",
      "class Token { kind!: string }\nconst token = Object.freeze(new Token());",
      "Token",
      255,
    ],
    [
      "an object whose class has a getter",
      `${TOKEN}\nclass Real { get kind(): string { return "a"; } }\nconst token: Token = Object.freeze(new Real());`,
      "Token",
      255,
    ],
    [
      "an object that lost its field through an optional type",
      `${TOKEN}\ninterface Loose { kind?: string }\nconst made: { kind: string } = { kind: "a" };\nconst loose: Loose = made;\ndelete loose.kind;\nconst token: Token = made;`,
      "Token",
      255,
    ],
    [
      "an object that lost its field through Reflect",
      'const token: Key = { id: 1 };\nReflect.deleteProperty(token, "id");\nObject.freeze(token);',
      "Key",
      255,
    ],
    ["a proxy", "const token: Key = new Proxy({ id: 1 }, {});", "Key", 255],
    [
      "a copy of an instance with a #field",
      `${HIDDEN}\nconst token: Box = Object.assign({}, new Box());`,
      "Box",
      255,
    ],
    [
      "a copy of an instance with a private field",
      `${BASE}\nconst token: Base = Object.freeze(Object.assign({}, new Base()));`,
      "Base",
      255,
    ],
    [
      "an instance of a class that is made twice",
      "const makeClass = () => class Box { id = 1; #secret = 2; read() { return this.#secret; } };\nconst First = makeClass();\nconst Second = makeClass();\nconst token = Object.freeze(new Second());\nexport const make = () => new First();",
      "InstanceType<typeof First>",
      255,
    ],
    [
      "an object that a wider type changed",
      "const token: { id: 1 } = { id: 1 };\nconst wide: Key = token;\nwide.id = 2;\nObject.freeze(token);",
      "{ id: 1 }",
      255,
    ],
    [
      "an object that changed after its type was narrowed",
      'interface Left { kind: "a" }\ninterface Right { kind: "b" }\nconst made = { kind: "a" } as Left | Right;\nconst change = () => { Object.assign(made, { kind: "b" }); };\nif (made.kind === "a") change();\nconst token = Object.freeze(made);',
      "Right",
      255,
    ],
    [
      "an object without its prototype",
      `${BASE}\nconst token = new Base();\nObject.setPrototypeOf(token, {});\nObject.freeze(token);`,
      "Base",
      255,
    ],
    [
      "an object of the wrong type after @ts-ignore",
      `${TOKEN}\n// @ts-ignore\nconst token: Token = Object.freeze({ id: 1 });`,
      "Token",
      3,
    ],
    ["another object as an instance with a #field", `${HIDDEN}\n${LITERAL}`, "Box", 255],
    ["another object as an instance with a private field", `${BASE}\n${LITERAL}`, "Base", 255],
    [
      "another object as an instance with a protected field",
      `class Box { id = 1; protected secret = 2; read() { return this.secret; } }\n${LITERAL}`,
      "Box",
      255,
    ],
    [
      "another object as an instance with a private constructor parameter",
      `class Box { id = 1; constructor(private secret: number) {} read() { return this.secret; } }\nexport const make = () => new Box(2);\n${LITERAL}`,
      "Box",
      255,
    ],
    [
      "an object of another kind",
      'interface Token { kind: "other" }\nconst token: { kind: "mark" } = Object.freeze({ kind: "mark" });',
      "Token",
      3,
    ],
  ])("considers that a caller can pass %s", async (_name, setup, type, exportedStatus) => {
    const token = `${setup}\nexport const getToken = () => token;`;
    const exported = await prove(
      `${token}
export const isToken = (given: ${type}) => ((given as unknown) === token ? 1 : 0);
TLA.contract(isToken, ({ exit }) => exit.ok && exit.value === 0);`,
      "zenon",
    );
    expect(exported.status).toBe(exportedStatus);
    const getBody = (claim: string) => `${token}
export class Api { static isToken(given: ${type}) { return (given as unknown) === token ? 1 : 0; } }
TLA.contract(Api.isToken, ({ exit }) => exit.ok && ${claim});`;
    expect(await getBodyVerdict(getBody("(exit.value === 0 || exit.value === 1)"))).toBe("proved");
    await expectUnproved(getBody("exit.value === 0"));
  });

  it.each([
    [
      "an argument",
      "export const run = (given: Counted) => (given === made ? 1 : 0);",
      "const made: Fn = Object.assign(() => {}, { count: 1 });",
    ],
    [
      "an argument with a class",
      "export const run = (given: Counted) => (given === Made ? 1 : 0);",
      "class Made { static count = 1; }",
    ],
    [
      "a call's result",
      "export const run = (given: Fn) => (keep(given) === given ? 1 : 0);",
      "export const keep = (given: Fn): Counted => given;\nTLA.contract(keep, ({ exit }) => exit.ok && TLA.modifies(() => []));",
    ],
  ])("refuses to compare %s of an object type with a function", async (_name, run, setup) => {
    const result = await prove(`interface Fn { (): void; count: number }
interface Counted { count: number }
${setup}
${run}
TLA.contract(run, ({ exit }) => exit.ok && exit.value === 0);`);
    expect(result.output).toContain("a comparison by identity of a function");
    expect(result.status).toBe(255);
  });
});
