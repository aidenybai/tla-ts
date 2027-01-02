import { describe, expect, it } from "vite-plus/test";
import { desugar } from "../../src/contracts/desugar";
import { TlaTypeScriptError } from "../../src/errors";
import { compileSymbolicProofSpec } from "../../src/typescript/symbolic/proof";
import { holdsInNode } from "./contract-harness";

interface Held {
  start: string;
  type: string;
  store: string;
  test: string;
}

const translate = (code: string, files: Record<string, string> = {}) =>
  compileSymbolicProofSpec({
    source: desugar(`import { TLA } from "tla";\n${code}`, "/spec.ts", "prove"),
    fileName: "/spec.ts",
    files: new Map(Object.entries(files)),
  }).source;

const isProved = (code: string, files: Record<string, string> = {}) => {
  try {
    const source = translate(code, files);
    const claims = [...source.matchAll(/\n\w+Contract[^\n]* ==\n([\s\S]*?)\n\n/g)];
    return claims.length > 0 && claims.every((claim) => claim[1].trim() === "TRUE");
  } catch (error) {
    if (error instanceof TlaTypeScriptError) return false;
    throw error;
  }
};

const createPut = (parameters: string, body: string, claim: string) => `
let total: any = 0;
export const raise = (): void => { total = 5; };
export const put = (${parameters}): any => { ${body} };
TLA.contract(put, ({ args, exit, pre }) => !exit.ok || (${claim}));
`;

const COUNTER = `export class Counter {
  at = 0;
  #raise(): void { this.at = 5; }
  get #next(): number { this.at = 6; return 1; }
  set #next(_to: number) { this.at = 7; }
  #double(): number { return this.at * 2; }
  #replace(): void { Math.max = () => 7; }
  run(): void { this.#raise(); }
  look(): number { return this.#next; }
  put(): void { this.#next = 1; }
  twice(): number { return this.#double(); }
  swap(): void { this.#replace(); }
  set level(to: number) { this.at = to; }
}
export class Nested extends Counter {
  #raise(): void { this.at = 9; }
  more(): void { this.#raise(); }
}`;

describe("contracts on an instance that a caller passes", () => {
  const createCounter = (type: string, call: string, claim: string) => `${COUNTER}
export const put = (held: ${type}): any => { held.at = 1; ${call} };
TLA.contract(put, ({ exit }) => ${claim});
`;
  const CALLS: [string, string, number][] = [
    ["Counter", "held.run(); return held.at;", 5],
    ["Counter", "held.look(); return held.at;", 6],
    ["Counter", "held.put(); return held.at;", 7],
    ["Counter", "return held.twice();", 2],
    ["Counter", "held.level = 8; return held.at;", 8],
    ["Nested", "held.level = 8; return held.at;", 8],
    ["Nested", "held.run(); return held.at;", 5],
    ["Nested", "held.more(); return held.at;", 9],
  ];

  it.each(CALLS)("run the private members of a %s in %s", (type, call, result) => {
    expect(isProved(createCounter(type, call, `exit.ok && exit.value === ${result}`))).toBe(true);
    expect(isProved(createCounter(type, call, "!exit.ok"))).toBe(false);
    expect(isProved(createCounter(type, call, "!exit.ok || exit.value === 1"))).toBe(false);
  });

  it("see what a private method writes into JavaScript's own objects", () => {
    const call = "held.swap(); return Math.max(1, 0);";
    expect(isProved(createCounter("Counter", call, "!exit.ok || exit.value === 1"))).toBe(false);
  });
});

describe("contracts on an instance from a list", () => {
  const createFirst = (claim: string) => `
export class Item { at = 0; run(): number { return 5; } raise(): void { this.at = 6; } }
export const put = (list: Item[]): any => {
  const held = list[0];
  if (held === undefined) throw 1;
  held.raise();
  return held.run() + held.at;
};
TLA.contract(put, ({ exit }) => !exit.ok || exit.value === ${claim});
`;

  it("run its methods", () => {
    expect(isProved(createFirst("11"))).toBe(true);
    expect(isProved(createFirst("5"))).toBe(false);
  });
});

describe("contracts on a method that runs through call, apply or bind", () => {
  const createRun = (name: string, run: string, body: string, claim: string) => `
export class Item {
  max: any = 0;
  ${name}(by: any): void { this.max = by; }
  run(): void { ${run.replaceAll("raise", `this.${name}`)} }
}
export const put = (held: Item): any => { ${body} };
TLA.contract(put, ({ exit }) => !exit.ok || exit.value === ${claim});
`;
  const RUNS = [
    "raise.call(this, 5);",
    "raise.apply(this, [5]);",
    "const go = raise.bind(this); go(5);",
  ];
  const CASES = ["#raise", "raise"].flatMap((name) => RUNS.map((run) => [name, run]));

  it.each(CASES)("follow %s in %s", (name, run) => {
    const body = "held.max = 0; held.run(); return held.max;";
    expect(isProved(createRun(name, run, body, "5"))).toBe(true);
    expect(isProved(createRun(name, run, body, "0"))).toBe(false);
  });

  it.each(["raise.call(Math as any, () => 7);", "raise.bind(Math as any)(() => 7);"])(
    "see what %s writes into JavaScript's own objects",
    (run) => {
      const body = "held.run(); return Math.max(1, 0);";
      expect(isProved(createRun("raise", run, body, "1"))).toBe(false);
    },
  );

  it("know that the function of a caller may do anything", () => {
    const source = createPut(
      "go: () => void",
      "total = 1; go.call(undefined); return total;",
      "exit.value === 1",
    );
    expect(isProved(source)).toBe(false);
  });

  it("see such a method taken to one of JavaScript's own objects", () => {
    const taken =
      "const box: any = Math; box.run = held.run; box.raise = held.raise; box.run(); return Math.max(1, 0);";
    expect(isProved(createRun("raise", "raise.call(this, () => 7);", taken, "1"))).toBe(false);
  });
});

describe("contracts on a private field that holds a literal", () => {
  const createRead = (literal: string, members: string, claim: string) => `
export class Item { #at: any = ${literal}; run(): any { return this.#at; } ${members} }
export const put = (held: Item): any => held.run();
TLA.contract(put, ({ exit }) => !exit.ok || exit.value === ${claim});
`;

  it.each(["4", '"a"', "true", "false"])("know the value %s", (literal) => {
    expect(isProved(createRead(literal, "", literal))).toBe(true);
    expect(isProved(createRead(literal, "", "5"))).toBe(false);
  });

  it("know the value in a class whose parent has a private field of that name", () => {
    const parent = "class Base { #at = 1; up(): void { this.#at = 9; } }";
    const source = createRead("4", "", "4").replace("class Item", "class Item extends Base");
    expect(isProved(parent + source)).toBe(true);
  });

  it.each([
    "up(): void { this.#at = 5; }",
    "up(): void { this.#at++; }",
    "up(): void { this.#at += 1; }",
    "constructor(by: number) { this.#at = by; }",
    "static up(other: any): void { (other.#at as any) = 5; }",
    "static up(other: Item): void { [(other as Item).#at] = [5]; }",
    "up = () => { const go = () => { for (this.#at of [7]); }; go(); };",
  ])("don't know the value next to %s", (members) => {
    expect(isProved(createRead("4", members, "4"))).toBe(false);
  });

  it("don't know the value of a field that only TypeScript calls private", () => {
    const source = createRead("4", "", "4").replaceAll("#at", "at").replace("at:", "private at:");
    expect(isProved(source)).toBe(false);
  });
});

describe("contracts on two arguments that may be one object", () => {
  const createShared = (parameters: string, body: string, claim: string) => `
interface User { name: string }
interface Admin extends User { n: number; in: { k: number } }
interface Box { user: User }
interface AdminBox extends Box { user: Admin }
export const put = (${parameters}): any => { ${body} };
TLA.contract(put, ({ args, exit, pre }) => !exit.ok || (${claim}));
`;
  const TWO = "value: User, item: Admin";
  const ONE = "exit.value === 1";

  it.each(["User", "{}", "object", "{ name?: string }"])(
    "know a field that only the second type declares next to %s",
    (type) => {
      const parameters = `value: ${type}, item: Admin`;
      const set = "item.n = 1; return item.n;";
      expect(isProved(createShared(parameters, set, ONE))).toBe(true);
      expect(isProved(createShared(parameters, set, "exit.value === 2"))).toBe(false);
      const isNumber = 'exit.value === "number"';
      expect(isProved(createShared(parameters, "return typeof item.n;", isNumber))).toBe(true);
      const run = "item.n = 1; return Math.max(1, 0);";
      expect(isProved(createShared(parameters, run, ONE))).toBe(true);
    },
  );

  it.each([
    ["value: Box, item: Admin", "item.n = 1; return item.n;"],
    ["value: Box, item: AdminBox", "item.user.n = 1; return item.user.n;"],
    ["value: Box, item: AdminBox", "value.user.name; item.user.n = 1; return item.user.n;"],
    ["value: { user?: User }, item: AdminBox", "item.user.n = 1; return item.user.n;"],
    [
      "value: User, item: Admin, last: Admin & { m: number }",
      "last.m = 1; item.n = 3; return last.m;",
    ],
    [
      "value: User[], item: Admin[]",
      "const one = item[0]; if (!one) return 1; one.n = 1; return one.n;",
    ],
    [
      "value: User[], item: Admin[], at: number",
      "const one = item[at]; if (!one) return 1; one.n = 1; return one.n;",
    ],
    [
      "value: User[], item: Admin[]",
      "const one = item.pop(); if (!one) return 1; one.n = 1; return one.n;",
    ],
    [
      "value: User[][], item: Admin[][]",
      "const one = item[0]?.[0]; if (!one) return 1; one.n = 1; return one.n;",
    ],
    [
      "value: readonly User[], item: Admin[]",
      "item.push({ name: 'a', n: 1, in: { k: 1 } }); return item[item.length - 1].n;",
    ],
    [TWO, "Object.freeze(value); item.n = 1; return item.n;"],
  ])("with %s, know the field after %s", (parameters, body) => {
    expect(isProved(createShared(parameters, body, ONE))).toBe(true);
    expect(isProved(createShared(parameters, body, "exit.value === 2"))).toBe(false);
  });

  it("compare such a field with its value before the call", () => {
    const late = "value.name = 'a'; item.n = item.n + 1;";
    expect(isProved(createShared(TWO, late, "args[1].n === pre(() => args[1].n) + 1"))).toBe(true);
    expect(isProved(createShared(TWO, late, "args[1].n === pre(() => args[1].n)"))).toBe(false);
    const name = "args[1].name === pre(() => args[1].name)";
    expect(isProved(createShared(TWO, "value.name = 'a';", name))).toBe(false);
    const inner = "args[1].in.k === pre(() => args[1].in.k)";
    expect(isProved(createShared(TWO, "item.n = 1;", inner))).toBe(true);
    expect(isProved(createShared(TWO, "item.in.k += 1;", inner))).toBe(false);
  });

  it.each([
    "item.n = 1; (value as any).n = 2; return item.n;",
    "item.n = 1; Object.assign(value, { n: 2 }); return item.n;",
    "item.n = 1; Object.defineProperty(value, 'n', { value: 2 }); return item.n;",
    "item.n = 1; (value as any).other; return item.n;",
    "item.name = 'a'; value.name = 'b'; return item.name === 'a' ? 1 : 2;",
    "delete (value as any).n; return typeof item.n === 'number' ? 1 : 2;",
    "delete (item as any).n; return typeof item.n === 'number' ? 1 : 2;",
    "return value !== item ? 1 : 2;",
    "Object.freeze(value); try { item.n = 1; } catch { return 2; } return 1;",
  ])("don't forget that they may be one in %s", (body) => {
    expect(isProved(createShared(TWO, body, ONE))).toBe(false);
  });

  it("keep a field deleted that the first type declares", () => {
    const body = "delete (value as any).n; return typeof item.n;";
    const source = `export class Item { n = 0; }${createShared("value: { n: number }, item: Item", body, 'exit.value === "number"')}`;
    expect(isProved(source)).toBe(false);
  });

  it("read a field again after a caller's code ran", () => {
    const parameters = `${TWO}, go: () => void`;
    const body = "const old = item.n; go(); return item.n === old;";
    expect(isProved(createShared(parameters, body, "exit.value"))).toBe(false);
    const before = "args[1].n === pre(() => args[1].n)";
    expect(isProved(createShared(parameters, "go();", before))).toBe(false);
  });
});

describe("contracts on a list that a caller passes", () => {
  const READS = ["list[0];", "list[index];", "list[list.length - 1];", "list[0] ?? 3;"];

  it.each(READS)("keep what it doesn't change in %s", (read) => {
    const createRead = (body: string, claim: string) =>
      createPut("held: { n: number }, list: number[], index: number", body, claim);
    const written = `held.n = 1; ${read} return held.n;`;
    expect(isProved(createRead(written, "exit.value === 1"))).toBe(true);
    expect(isProved(createRead(written, "exit.value === 2"))).toBe(false);
    const kept = `const before = held.n; ${read} return before === held.n;`;
    expect(isProved(createRead(kept, "exit.value"))).toBe(true);
  });
});

describe("contracts on a list or a record that a caller passes", () => {
  const TYPES = [
    "interface User { id: number; age?: number }",
    "type User = { id: number; readonly age: number };",
    "export class User { id = 0; age = 0; }",
  ];
  const createUse = (parameters: string, body: string, claim: string, type = TYPES[0]) => `
${type}
export const run = (${parameters}): any => { ${body} };
TLA.contract(run, ({ args, exit }) => exit.ok && (${claim}));
`;

  it.each([
    ["users: User[]", "return users[0];", "exit.value === args[0][0]"],
    ["users: User[]", "return users[0]?.id ?? 7;", "exit.value === (args[0][0]?.id ?? 7)"],
    [
      "users: User[], user: User",
      "const first = users[0]; user.id = 2; return user.id;",
      "exit.value === 2",
    ],
    ["users: User[]", "return users[0];", "args[0].length > 0 || exit.value === undefined"],
    ["values: number[]", "return values[0];", "exit.value === args[0][0]"],
    ["counts: { [key: string]: number }", "counts.a = 1; return counts.a;", "exit.value === 1"],
    ["counts: { [key: string]: number }", "return counts.a;", "exit.value === args[0].a"],
    ["counts: { [key: number]: User }", "return counts[1];", "exit.value === args[0][1]"],
    [
      "counts: { a: number; [key: string]: number }",
      "counts.b = 1; return counts.a;",
      "exit.value === args[0].a",
    ],
  ])("with %s, prove what %s does", (parameters, body, claim) => {
    for (const type of TYPES) {
      expect(isProved(createUse(parameters, body, claim, type))).toBe(true);
    }
  });

  it.each([
    ["users: User[]", "return users[0];", "exit.value !== undefined"],
    ["users: User[], user: User", "return users[0];", "exit.value !== args[1]"],
    ["counts: { [key: string]: number }", "return counts.a;", "exit.value === undefined"],
    ["counts: { [key: string]: number }", "return counts.a;", "exit.value !== undefined"],
    ["counts: { [key: string]: number }", "return 'a' in counts;", "exit.value"],
    ["counts: { [key: string]: number }", "return 'a' in counts;", "!exit.value"],
    ["counts: { [key: string]: number }", "return Object.hasOwn(counts, 'a');", "!exit.value"],
    [
      "counts: { [key: string]: number }, other: { a: number }",
      "counts.a = 1; return other.a;",
      "exit.value !== 1",
    ],
    [
      "counts: { [key: `x${string}`]: number }",
      "return (counts as any).y;",
      "typeof exit.value !== 'bigint'",
    ],
  ])("with %s, refuse what %s doesn't do", (parameters, body, claim) => {
    expect(isProved(createUse(parameters, body, claim))).toBe(false);
  });

  it("know that an object with an index signature may have no prototype", () => {
    const parameters = "counts: { [key: string]: number }";
    const read = "return counts.toString;";
    expect(Object.create(null).toString).toBe(undefined);
    expect(isProved(createUse(parameters, read, "exit.value !== undefined"))).toBe(false);
    expect(isProved(createUse(parameters, read, "exit.value === undefined"))).toBe(false);
  });

  it("don't compare a value of any type with itself, which may be NaN", () => {
    const createBox = (claim: string) => `
export const read = <Value,>(box: { value: Value }): Value => box.value;
TLA.contract(read, ({ args, exit }) => exit.ok && ${claim});
`;
    expect(isProved(createBox("exit.value === args[0].value"))).toBe(false);
    expect(isProved(createBox("Object.is(exit.value, args[0].value)"))).toBe(true);
  });

  it.each([
    ["count: number, other: unknown", "count; return other === other;"],
    ["other: unknown, count: number", "const isSame = other === other; count; return isSame;"],
    [
      "other: unknown, held: { age: number } | string",
      'const isSame = other === other; if (typeof held === "string") return isSame; held.age; return isSame;',
    ],
  ])("take it for no NaN where (%s) makes every number an integer", (parameters, body) => {
    expect(isProved(createUse(parameters, body, "exit.value === true"))).toBe(true);
  });

  it("don't take a field that the type leaves out for no NaN beside a string", () => {
    const program = (type: string) => `
export const run = (held: { n: ${type} }): any => { const made: any = (held as any).other; return made === made; };
TLA.contract(run, ({ exit }) => !exit.ok || exit.value === true);`;
    expect(holdsInNode(program("string"), '[{ n: "a", other: NaN }]')).toBe(false);
    expect(isProved(program("string"))).toBe(false);
    expect(isProved(program("number"))).toBe(true);
  });

  it.each([
    ["Number(text)", '[1, "a"]'],
    ["Date.parse(text)", '[1, "a"]'],
    ["Math.sqrt(count)", '[-1, "a"]'],
  ])("don't take %s for no NaN beside a number", (made, passed) => {
    const program = `
export const run = (count: number, text: string): any => { const made: any = ${made}; count; return made === made; };
TLA.contract(run, ({ exit }) => !exit.ok || exit.value === true);`;
    expect(holdsInNode(program, passed)).toBe(false);
    expect(isProved(program)).toBe(false);
  });
});

describe("contracts on two arguments of related classes", () => {
  const CLASSES = `
export class User {
  id = 0;
  #own = 0;
  get(): number { return this.#own; }
  set(next: number): void { this.#own = next; }
  kind(): number { return 1; }
}
export class Member extends User {
  #own = 0;
  own(): number { return this.#own; }
  setOwn(next: number): void { this.#own = next; }
}
export class Admin extends Member {
  #own = 0;
  #double(): number { return this.#own * 2; }
  rank(): number { return this.#own; }
  setRank(next: number): void { this.#own = next; }
  rise(): number { this.#own = 4; return this.#double(); }
  kind(): number { return 2; }
}`;
  const ORDERS = ["user: User, admin: Admin", "admin: Admin, user: User"];
  const createUse = (parameters: string, body: string, claim: string) => `
${CLASSES}
export const run = (${parameters}): any => { ${body} };
TLA.contract(run, ({ exit }) => exit.ok && (${claim}));
`;

  it.each([
    ["user.id = 1; admin.setRank(2); return admin.rank();", "exit.value === 2"],
    ["user.id = 1; return admin.rise();", "exit.value === 8"],
    ["user.get(); return admin.kind();", "exit.value === 2"],
    ["user.id = 1; return admin instanceof Admin;", "exit.value"],
    ["user.get(); return admin.own() === admin.own();", "exit.value"],
    ["Object.freeze(user); admin.setRank(4); return admin.rank();", "exit.value === 4"],
  ])("prove what %s does", (body, claim) => {
    for (const parameters of ORDERS) {
      expect(isProved(createUse(parameters, body, claim))).toBe(true);
    }
  });

  it.each([
    ["user.id = 1; admin.id = 2; return user.id;", "exit.value === 1"],
    ["user.id = 1; admin.id = 2; return user.id;", "exit.value === 2"],
    ["user.get(); return user.kind();", "exit.value === 1"],
    ["return (user as any) === admin;", "!exit.value"],
    ["user.get(); return admin.own() === admin.rank();", "exit.value"],
    ["user.get(); return admin.get() === admin.own();", "exit.value"],
  ])("refuse what %s doesn't always do", (body, claim) => {
    for (const parameters of ORDERS) {
      expect(isProved(createUse(parameters, body, claim))).toBe(false);
    }
  });
});

describe("contracts on an argument of any kind", () => {
  const createCheck = (type: string, body: string, claim: string) => `
const kept = {};
const given: any[] = [];
export const get = () => given;
let total = 1;
export const raise = (): void => { total = 5; };
export const put = (value: ${type}, other: { n: number }): any => { ${body} };
TLA.contract(put, ({ args, exit }) => ${claim});
`;
  const TYPES = ["{}", "object"];
  const KINDS = [
    "Array.isArray(value)",
    "typeof value === 'function'",
    "value instanceof Map",
    "Object.getPrototypeOf(value) === null",
    "Object.isFrozen(value)",
    "value === (Math as any)",
    "value === (given as any)",
    "value === (other as any)",
    "Object.hasOwn(value, 'a')",
    "Object.keys(Object(value)).length === 0",
    "(Object.create(value) as any).a === undefined",
  ];
  const CASES = TYPES.flatMap((type) => KINDS.map((kind) => [type, kind]));

  it.each(CASES)("of type %s, know neither answer of %s", (type, kind) => {
    const body = `return ${kind};`;
    expect(isProved(createCheck(type, body, "!exit.ok || exit.value === true"))).toBe(false);
    expect(isProved(createCheck(type, body, "!exit.ok || exit.value === false"))).toBe(false);
    const isEither = "!exit.ok || exit.value === true || exit.value === false";
    expect(isProved(createCheck(type, body, isEither))).toBe(true);
  });

  it.each(["string", "number", "boolean", "bigint", "symbol"])("of type {} may be a %s", (kind) => {
    const body = `return typeof value === "${kind}";`;
    expect(isProved(createCheck("{}", body, "!exit.ok || exit.value === false"))).toBe(false);
    expect(isProved(createCheck("object", body, "exit.ok && exit.value === false"))).toBe(true);
  });

  it.each(TYPES)("of type %s, know that it isn't an object that no caller holds", (type) => {
    const body = "return value !== kept;";
    expect(isProved(createCheck(type, body, "exit.ok && exit.value === true"))).toBe(true);
  });

  it.each(TYPES)("of type %s, run what a field of it hides", (type) => {
    const body = "(value as any).other; return Math.max(1, 0);";
    expect(isProved(createCheck(type, body, "!exit.ok || exit.value === 1"))).toBe(false);
  });

  const TRAPPED = [
    "Object.getPrototypeOf(value);",
    "Object.freeze(value);",
    "Object.isFrozen(value);",
    "Object.prototype.toString.call(value);",
  ];
  const TRAPS = TYPES.flatMap((type) => TRAPPED.map((run) => [type, run]));

  it.each(TRAPS)("of type %s, may be a proxy whose trap runs in %s", (type, run) => {
    const body = `total = 1; ${run} return total;`;
    expect(isProved(createCheck(type, body, "!exit.ok || exit.value === 1"))).toBe(false);
    expect(isProved(createCheck(type, body, "exit.ok"))).toBe(false);
  });

  const NARROWED: [string, string, string][] = [
    ["Object.isFrozen(Object.freeze(value))", "1", "exit.value === true"],
    ["Object.getPrototypeOf(value)", "typeof made === 'object'", "exit.value !== undefined"],
    ["(other.n = 1)", "other.n", "exit.value === 1"],
    ["Object.freeze(value)", "(other.n = 1, other.n)", "exit.value === 1"],
  ];

  it.each(NARROWED)("keep proving after %s", (run, returned, claim) => {
    for (const type of TYPES) {
      const result = returned === "1" ? "made" : returned;
      const body = `const made = ${run}; return ${result};`;
      expect(isProved(createCheck(type, body, `!exit.ok || ${claim}`))).toBe(true);
    }
  });

  it.each(TYPES)("of type %s, may be a function with any field", (type) => {
    const createFunction = (body: string) =>
      createCheck(
        type,
        `if (typeof value !== "function") return 1; ${body}`,
        "!exit.ok || exit.value === 1",
      );
    for (const answer of ["Object.hasOwn(value, 'n')", "!Object.hasOwn(value, 'n')"]) {
      expect(isProved(createFunction(`return ${answer} ? 1 : 2;`))).toBe(false);
    }
    expect(
      isProved(
        createFunction("total = 1; Object.prototype.toString.call(value); return total as any;"),
      ),
    ).toBe(false);
    expect(isProved(createFunction("other.n = 1; return other.n;"))).toBe(true);
  });

  it.each(["hasOwnProperty", "propertyIsEnumerable"])(
    "know neither answer of %s, which may run code",
    (method) => {
      for (const type of TYPES) {
        const body = `total = 1; const held = (value as any).${method}("n");`;
        const createAnswer = (returned: string, claim: string) =>
          createCheck(type, `${body} return ${returned};`, `!exit.ok || ${claim}`);
        expect(isProved(createAnswer("3", "exit.value === 3"))).toBe(true);
        expect(isProved(createAnswer("total", "exit.value === 1"))).toBe(false);
        expect(isProved(createAnswer("held", "exit.value === true"))).toBe(false);
        expect(isProved(createAnswer("held", "exit.value === false"))).toBe(false);
      }
    },
  );

  it.each(TYPES)("of type %s, may have a prototype of its own", (type) => {
    const check = "made === null || made === Object.prototype || Array.isArray(value)";
    const body = `if (typeof value !== "object") return true; const made = Object.getPrototypeOf(value); return ${check};`;
    expect(isProved(createCheck(type, body, "!exit.ok || exit.value === true"))).toBe(false);
  });

  it.each(TYPES)("of type %s, may be a list for a method that they lend", (type) => {
    const body = "Array.prototype.slice.call(value as any); return 1;";
    expect(isProved(createCheck(type, body, "!exit.ok"))).toBe(false);
  });

  it("of a type that says more, have what it says", () => {
    const isObject = 'exit.ok && exit.value === "object"';
    const body = "return typeof value;";
    expect(isProved(createCheck("{ [key: string]: number }", body, isObject))).toBe(true);
    const isFunction = 'exit.ok && exit.value === "function"';
    expect(isProved(createCheck("new () => object", body, isFunction))).toBe(true);
    const empty = `export class Empty {}${createCheck("Empty", "return value instanceof Empty;", "exit.ok && exit.value === true")}`;
    expect(isProved(empty)).toBe(true);
  });

  it.each(TYPES)("of type %s, give it back as it is", (type) => {
    const isSame = "exit.ok && Object.is(exit.value, args[0])";
    expect(isProved(createCheck(type, "return value;", isSame))).toBe(true);
    const program = createCheck(type, "return value;", "exit.ok && exit.value === args[0]");
    expect(isProved(program)).toBe(true);
    const withoutNumber = program.replace("{ n: number }", "{ n: string }");
    expect(isProved(withoutNumber)).toBe(type === "object");
  });
});

describe("contracts on an instance with private fields", () => {
  const CLASSES = `export class Base {
  #at = 1;
  read(): number { return this.#at; }
  set(to: number): void { this.#at = to; }
}
export class Sub extends Base {
  #at = 2;
  look(): number { return this.#at; }
  put(to: number): void { this.#at = to; }
}`;
  const createUse = (body: string, claim: string) => `${CLASSES}
export const put = (held: Sub): any => { ${body} };
TLA.contract(put, ({ exit }) => ${claim});
`;

  it("keep two private fields of one name apart", () => {
    const body = "held.set(3); held.put(4); return [held.read(), held.look()].join();";
    expect(isProved(createUse(body, 'exit.ok && exit.value === "3,4"'))).toBe(true);
    expect(isProved(createUse(body, '!exit.ok || exit.value === "4,4"'))).toBe(false);
    const equal = "return held.read() === held.look();";
    expect(isProved(createUse(equal, "exit.ok"))).toBe(true);
    expect(isProved(createUse(equal, "!exit.ok || exit.value"))).toBe(false);
    const type = "return typeof held.read();";
    expect(isProved(createUse(type, 'exit.ok && exit.value === "number"'))).toBe(true);
  });

  it("read a private field that the types of a package don't name", () => {
    const files = {
      "/node_modules/pad/package.json": JSON.stringify({
        name: "pad",
        version: "1.0.0",
        type: "module",
        exports: { types: "./index.d.ts", default: "./index.js" },
      }),
      "/node_modules/pad/index.js":
        "export class Pad { #at = 1; read() { return this.#at; } set(to) { this.#at = to; } }",
      "/node_modules/pad/index.d.ts":
        "export declare class Pad { #private; read(): number; set(to: number): void; }",
    };
    const constant = {
      ...files,
      "/node_modules/pad/index.js": "export class Pad { #at = 1; read() { return this.#at; } }",
    };
    const createPad = (body: string, claim: string) => `
import { Pad } from "pad";
const put = (held: Pad): any => { ${body} };
TLA.contract(put, ({ exit }) => ${claim});
`;
    const isOne = "exit.ok && exit.value === 1";
    expect(isProved(createPad("return held.read();", isOne), constant)).toBe(true);
    expect(isProved(createPad("return held.read();", isOne), files)).toBe(false);
    const set = "held.set(3); return held.read();";
    expect(isProved(createPad("return held.read();", "!exit.ok"), files)).toBe(false);
    expect(isProved(createPad(set, "exit.ok && exit.value === 3"), files)).toBe(true);
    expect(isProved(createPad(set, "!exit.ok || exit.value === 4"), files)).toBe(false);
  });
});

describe("contracts that read a field which the type of an argument doesn't declare", () => {
  const ITEM = "export class Item { at = 0; }";
  const TYPES = ["{ n: number }", "number[]", "[number]", "() => number", "Item"];
  const READS = [
    "(held as any).other;",
    "(held as any).other = 1;",
    "(held as any)[Symbol.for('one')];",
  ];
  const CASES = TYPES.flatMap((type) => READS.map((read) => [type, read]));
  const createRead = (type: string, body: string, claim: string) =>
    `${type === "Item" ? ITEM : ""}${createPut(`held: ${type}`, body, claim)}`;

  it.each(CASES)("run a hidden accessor of %s for %s", (type, read) => {
    const isOne = "exit.value === 1";
    const own = `const own = { n: 1 }; ${read} return own.n;`;
    expect(isProved(createRead(type, `total = 1; ${read} return total;`, isOne))).toBe(false);
    expect(isProved(createRead(type, `${read} return Math.max(1, 0);`, isOne))).toBe(false);
    expect(isProved(createRead(type, own, isOne))).toBe(true);
  });

  it.each(READS)("know what a hidden accessor can't do for %s", (read) => {
    for (const type of ["{ n: number }", "[number]"]) {
      const body = `total = 1; ${read} return total;`;
      expect(isProved(createRead(type, body, "exit.value === 1 || exit.value === 5"))).toBe(true);
    }
  });

  it.each(TYPES)("don't know the value of such a field of %s", (type) => {
    const read = "return (held as any).other;";
    expect(isProved(createRead(type, read, "exit.value === undefined"))).toBe(false);
    expect(isProved(createRead(type, read, "typeof exit.value !== 'bigint' || true"))).toBe(true);
  });

  it("read past the end of a list without running code", () => {
    const body = "total = 1; held[1]; return total;";
    expect(isProved(createPut("held: [number]", body, "exit.value === 1"))).toBe(true);
  });

  const FIELDS: [string, string][] = [
    ["held: { n: number }", "held.n"],
    ["held: { in: { n: number } }", "held.in.n"],
    ["held: { in: { n: number } }", "held.in"],
    ["held: { run: () => number }", "held.run"],
    ["held: { n: number }, more: { n: number }", "more.n"],
    ["held: { n: number }, more: [number]", "more[0]"],
    ["held: { n: number }, more: number[]", "more.length"],
    ["held: Item", "held.at"],
  ];

  it.each(FIELDS)("with %s, forget %s", (parameters, field) => {
    const body = `const before = ${field}; (held as any).other; return ${field} === before;`;
    expect(isProved(ITEM + createPut(parameters, body, "exit.value"))).toBe(false);
  });

  it.each(FIELDS)("with %s, keep one value of %s until code runs again", (parameters, field) => {
    const body = `(held as any).other; const before = ${field}; return ${field} === before;`;
    expect(isProved(ITEM + createPut(parameters, body, "exit.value"))).toBe(true);
  });

  it("run a hidden setter in place of a method that every object has", () => {
    const body = "held.n = 1; (held as any).toString = 1; return held.n;";
    expect(isProved(createPut("held: { n: number }", body, "exit.value === 1"))).toBe(false);
  });

  it("read an argument after the call", () => {
    const type = "held: { n: number }";
    const late = "(held as any).other; return held.n;";
    const early = "const before = held.n; (held as any).other; return before;";
    const AFTER = "exit.value === args[0].n";
    const BEFORE = "exit.value === pre(() => args[0].n)";
    expect(isProved(createPut(type, late, AFTER))).toBe(true);
    expect(isProved(createPut(type, late, BEFORE))).toBe(false);
    expect(isProved(createPut(type, early, AFTER))).toBe(false);
    expect(isProved(createPut(type, early, BEFORE))).toBe(true);
  });

  it("run no code for a claim", () => {
    const claim = "typeof (args[0] as any).other === 'bigint' || exit.value === args[0].n";
    expect(isProved(createPut("held: { n: number }", "return held.n;", claim))).toBe(true);
  });

  it("know an object that the function stored in an argument no more", () => {
    const type = "held: { in: { n: number } }";
    const store = "const own = { n: 1 }; held.in = own; (held as any).other;";
    expect(isProved(createPut(type, `${store} return own.n;`, "exit.value === 1"))).toBe(false);
    expect(isProved(createPut(type, `${store} return held.in === own;`, "exit.value"))).toBe(false);
    expect(isProved(createPut(type, `${store} return held.in === own;`, "!exit.value"))).toBe(
      false,
    );
    const list = "const own = { n: 1 }; held.push(own); (held as any).other;";
    const last = `${list} return held[held.length - 1] === own;`;
    expect(isProved(createPut("held: { n: number }[]", last, "!exit.value"))).toBe(false);
  });
});

describe("contracts that join lists", () => {
  it("run what an argument hides behind Symbol.isConcatSpreadable", () => {
    const types = [
      "[number]",
      "number[]",
      "() => void",
      "{ n: number }",
      "{ n: number; kind?: number }",
    ];
    for (const type of types) {
      const body = "total = 1; ([7] as any[]).concat(held); return total;";
      const program = createPut(`held: ${type}`, body, "exit.value === 1");
      expect(isProved(program)).toBe(false);
    }
  });

  it("keep a variable that no export writes", () => {
    const body = "total = 1; ([7] as any[]).concat(held); return total;";
    const program = createPut("held: { n: number }", body, "exit.value === 1");
    expect(isProved(program.replace("total = 5", "total"))).toBe(true);
  });

  it("don't know whether an argument is spread", () => {
    for (const type of ["[number, number]", "() => void"]) {
      const body = "return ([] as any[]).concat(held).length;";
      expect(isProved(createPut(`held: ${type}`, body, "exit.value === 1"))).toBe(false);
      expect(isProved(createPut(`held: ${type}`, body, "exit.value === 2"))).toBe(false);
    }
  });

  it("know the elements before an argument", () => {
    for (const type of ["[number, number]", "number[]", "() => void"]) {
      const body = "return ([7, 8] as any[]).concat(held)[1];";
      expect(isProved(createPut(`held: ${type}`, body, "exit.value === 8"))).toBe(true);
      expect(isProved(createPut(`held: ${type}`, body, "exit.value === 7"))).toBe(false);
    }
  });

  it("keep what no caller can change", () => {
    const list = "return ([] as any[]).concat([held]).length;";
    expect(isProved(createPut("held: { n: number }", list, "exit.value === 1"))).toBe(true);
    const text = 'return ["a"].concat(held).length;';
    expect(isProved(createPut("held: string", text, "exit.value === 2"))).toBe(true);
  });

  it("know no element after a hole or after one that they drop", () => {
    const start =
      "const apply = Reflect.apply; const pop = Array.prototype.pop; const has = Object.hasOwn;";
    const joinList = (body: string) =>
      `${start}${createPut("held: number[]", body, "exit.value === 7")}`;
    const hole =
      "const made = ([7, , 8] as any[]).concat(held); return has(made, 1) || has(made, 3) ? 7 : 1;";
    const createDrop = (list: string) =>
      `const made = (${list} as any[]).concat(held); apply(pop, made, []); return made[0];`;
    expect(isProved(joinList(hole))).toBe(false);
    expect(isProved(joinList(createDrop("[7]")))).toBe(false);
    expect(isProved(joinList(createDrop("[7, 8]")))).toBe(true);
  });

  it("count the elements before an argument", () => {
    const body = "return ([7, 8] as any[]).concat(held).length;";
    const source = translate(createPut("held: () => void", body, "exit.value >= 2"));
    expect(source).toMatch(/_length \+ 2 >= 2/);
  });

  it("write elements that no setter of a prototype sees", () => {
    const mapped = "return [1].map(() => { (held as any).other; return 2; })[0];";
    expect(isProved(createPut("held: { n: number }", mapped, "exit.value === 2"))).toBe(true);
  });

  it("forget the elements of a tuple that they spread", () => {
    const body =
      "const before = held[0]; const made = [7].concat(held); return made.length < 3 || made[1] === before;";
    expect(isProved(createPut("held: [number, number]", body, "exit.value"))).toBe(false);
  });
});

describe("contracts on a lazy iterator", () => {
  const SETUP =
    "let count: any = 0; const run: any = ([1, 2].values() as any).map(() => { count = 1; return 1; });";
  const HELPERS = ["run", "run.take(1)", "run.drop(1)", "run.map((one: any) => one)"];
  const USES = [
    "(structuredClone({}), held.next());",
    "(structuredClone({}), [...held]);",
    "(structuredClone({}), box.held.next());",
    "given(held);",
    "given(box);",
  ];

  it.each(USES)("run its callback in %s", (use) => {
    for (const helper of HELPERS) {
      const body = `${SETUP} const held = ${helper}; const box = { held }; ${use} return count;`;
      expect(isProved(createPut("given: any", body, "exit.value === 0"))).toBe(false);
    }
  });

  it.each(USES)("keep what the callback leaves alone in %s", (use) => {
    const body = `const own = { n: 1 }; ${SETUP} const held = run; const box = { held }; ${use} return own.n;`;
    expect(isProved(createPut("given: any", body, "exit.value === 1"))).toBe(true);
  });

  it("forget what the callback changes when a caller gets the iterator", () => {
    const body = `const own = { n: 0 }; const run: any = ([1].values() as any).map(() => { own.n = 1; return 1; }); given(RUN); return own.n;`;
    for (const handed of ["run", "{ run }", "run.take(1)"]) {
      const code = body.replace("RUN", handed);
      expect(isProved(createPut("given: any", code, "exit.value === 0"))).toBe(false);
    }
  });

  it("run the callbacks of filter and flatMap", () => {
    for (const method of ["filter", "flatMap"]) {
      const body = `let count: any = 0; const held: any = ([1].values() as any).${method}(() => { count = 1; return [1]; }); (structuredClone({}), held.next()); return count;`;
      expect(isProved(createPut("given: any", body, "exit.value === 0"))).toBe(false);
    }
  });
});

describe("contracts that hand something of their own to a caller", () => {
  const HANDS: [string, string, string][] = [
    ["new (one: any) => object", "new held(GIVEN);", "new held(1);"],
    ["new (one: any) => object", "new held({ go: GIVEN });", "new held(1);"],
    ["{ n: number }", "(held as any).other = GIVEN;", "(held as any).next;"],
  ];
  const createHanding = (hand: [string, string, string], body: string, claim: string) =>
    createPut(
      `held: ${hand[0]}`,
      body
        .replace(/HAND\((.*?)\);;/, (_text, given) => hand[1].replace("GIVEN", given))
        .replace("AGAIN;", hand[2]),
      claim,
    );

  it.each([
    ["writes a field", "const own = { n: 0 }; HAND(() => { own.n = 1; });; return own.n;"],
    ["writes a variable", "let own = 0; HAND(() => { own = 1; });; return own;"],
    ["returns an object", "const own = { n: 0 }; HAND(() => own);; return own.n;"],
    ["passes an object on", "const own = { n: 0 }; HAND((run: any) => run(own));; return own.n;"],
    [
      "calls a function",
      "const own = { n: 0 }; const go = () => { own.n = 1; }; HAND(() => go());; return own.n;",
    ],
    [
      "writes what a variable holds later",
      "const own = { n: 0 }; let box: any = { n: 0 }; HAND(() => { box.n = 1; });; box = own; AGAIN; return own.n;",
    ],
    [
      "writes again",
      "const own = { n: 0 }; HAND(() => { own.n = 1; });; own.n = 0; AGAIN; return own.n;",
    ],
    ["is a class", "const own = { n: 0 }; HAND(class { at = (own.n = 1); });; return own.n;"],
  ])("forget what a function that %s can change", (_name, body) => {
    for (const hand of HANDS) {
      expect(isProved(createHanding(hand, body, "exit.value === 0"))).toBe(false);
    }
  });

  it.each([
    ["does nothing", "const own = { n: 0 }; HAND(() => 1);; return own.n;"],
    ["only reads", "const own = { n: 0 }; HAND(() => own.n);; return own.n;"],
    [
      "writes elsewhere",
      "const own = { n: 0 }; const two = { n: 0 }; HAND(() => { two.n = 1; });; return own.n;",
    ],
    ["wrote before", "const own = { n: 1 }; HAND(() => { own.n = 1; });; own.n = 0; return own.n;"],
  ])("keep the rest when a function %s", (_name, body) => {
    for (const hand of HANDS) {
      expect(isProved(createHanding(hand, body, "exit.value === 0"))).toBe(true);
    }
  });

  it.each([
    "[own].values()",
    "[own].entries()",
    "new Map([[1, own]]).values()",
    "new Map([[own, 1]]).keys()",
    "new Set([own]).values()",
    "([own].values() as any).take(1)",
    "([1].values() as any).map(() => own)",
    "([1].values() as any).map(() => { own.n = 1; })",
  ])("forget an object that the caller gets from %s", (given) => {
    for (const hand of HANDS) {
      const body = `const own = { n: 0 }; HAND(${given});; return own.n;`;
      expect(isProved(createHanding(hand, body, "exit.value === 0"))).toBe(false);
    }
  });

  it.each([
    "[1].values()",
    "new Map([[1, 2]]).values()",
    "([1].values() as any).map(() => 1)",
    "'ab'[Symbol.iterator]()",
  ])("keep an object that the caller can't get from %s", (given) => {
    for (const hand of HANDS) {
      const body = `const own = { n: 0 }; HAND(${given});; return own.n;`;
      expect(isProved(createHanding(hand, body, "exit.value === 0"))).toBe(true);
    }
  });

  const STORES: [string, string][] = [
    ["held.go = GO;", ""],
    ["held.go = [{ go: GO }];", ""],
    ["go = GO;", "export let go: any = undefined;"],
  ];
  const createTest = (store: [string, string], code: string, claim: string) => `${store[1]}
export const put = (held: { go: any }, given: unknown): any => {
  const own = { n: 0, other: 0 };
  ${store[0].replace("GO", `() => { ${code} }`)}
  given instanceof Error;
  return ${claim};
};
TLA.contract(put, ({ exit }) => !exit.ok || exit.value);
`;

  it.each([
    ["own.n = 1;", "own.n === 0"],
    ["Math.max = () => 7;", "Math.max(1, 2) === 2"],
    ["const math: any = Math; math.max = () => 7;", "Math.max(1, 2) === 2"],
    ["Object.assign(globalThis, { Math: { max: () => 7 } });", "Math.max(1, 2) === 2"],
  ])("run a stored function with %s in an instanceof test", (code, claim) => {
    for (const store of STORES) expect(isProved(createTest(store, code, claim))).toBe(false);
  });

  it.each([
    ["own.other = 1;", "own.n === 0"],
    ["own.n;", "own.other === 0"],
  ])("keep what a stored function with %s leaves alone", (code, claim) => {
    for (const store of STORES) expect(isProved(createTest(store, code, claim))).toBe(true);
  });
});

describe("contracts on two arguments and an object that a caller holds", () => {
  const compare = (result: string) => `const NONE = Object.freeze({ id: 1 });
export const getNone = () => NONE;
export const run = (left: { id: number }, right: { id: number }) => (${result});
TLA.contract(run, ({ exit }) => !exit.ok || exit.value === 1);
`;

  it("don't take the second for another object because the first is one", () => {
    expect(isProved(compare("left !== NONE && right === NONE ? 0 : 1"))).toBe(false);
  });

  it.each([
    "left === NONE ? 1 : left === NONE ? 0 : 1",
    "right === NONE || right !== NONE ? 1 : 0",
  ])("remember the answer for one argument in %s", (result) => {
    expect(isProved(compare(result))).toBe(true);
  });
});

describe("contracts on an argument and an object that an earlier call made", () => {
  const HELD: [string, Held][] = [
    ["a variable", { start: "{ id: 0 }", type: "Key", store: "held = key;", test: "held === key" }],
    ["a list", { start: "[]", type: "Key[]", store: "held = [key];", test: "held[0] === key" }],
    [
      "a field",
      { start: "{}", type: "{ key?: Key }", store: "held.key = key;", test: "held.key === key" },
    ],
    [
      "a set",
      { start: "new Set()", type: "Set<Key>", store: "held.add(key);", test: "held.has(key)" },
    ],
  ];

  it.each(HELD)(
    "doesn't take the argument for another object than the one in %s",
    (_title, held) => {
      const program = `interface Key { id: number }
let held: ${held.type} = ${held.start};
export const make = (): Key => { const key: Key = { id: 1 }; ${held.store} return key; };
export const find = (key: Key): any => ${held.test};
TLA.contract(find, ({ exit }) => exit.value === false);`;
      expect(holdsInNode(program, "[make()]")).toBe(false);
      expect(isProved(program)).toBe(false);
    },
  );
});

describe("laws on a record that may be a list", () => {
  it.each([
    ["held.length >= 0", "TRUE"],
    ["held.length >= 1", "~isOfKind \\/ ~(held.length \\in 0 .. 4294967295) \\/ held.length >= 1"],
  ])("know the length of a list in %s", (test, claim) => {
    const source = translate(
      `export const isLong = (held: { length: number }): boolean => (Array.isArray(held) ? ${test} : true);
TLA.contract(isLong, ({ exit }) => exit.ok);`,
    );
    expect(source).toMatch(/\nisLong\(held[^\n]* ==\n/);
    expect(source).toContain(` ==\n  ${claim}\n`);
  });
});
