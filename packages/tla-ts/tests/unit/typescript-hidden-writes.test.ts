import { describe, expect, it } from "vite-plus/test";
import { desugar } from "../../src/contracts/desugar";
import { TlaTypeScriptError } from "../../src/errors";
import { compileSymbolicProofSpec } from "../../src/typescript/symbolic/proof";

const isProved = (body: string) => {
  try {
    const source = compileSymbolicProofSpec({
      source: desugar(`import { TLA } from "tla";\n${body}`, "spec.ts", "prove"),
      fileName: "/spec.ts",
    }).source;
    const claims = [...source.matchAll(/\n\w+Contract[^\n]* ==\n([\s\S]*?)\n\n/g)];
    return claims.length > 0 && claims.every((claim) => claim[1].trim() === "TRUE");
  } catch (error) {
    if (error instanceof TlaTypeScriptError) return false;
    throw error;
  }
};

const STATE = `const held: any = { count: 5, 0: 5 };
const spare: any = { count: 5, 0: 5 };
const list: any[] = [1, 2];
const word: any = /a/;
const give: any = function () { return held; };
class Own { count = 5; }
const echo: any = function (one: any) { return one; };
class Base { constructor(one: any) { return one; } }
class Mid extends Base {}
`;

const LOUD = "{ constructor(...all: any[]) { super(...all); held.count = 6; } }";

const createPut = (setup: string, part: string, read: string) => `${STATE}${setup}
export const put = (size: number): any => {
  try { [String(size)].forEach(() => { ${part} }); } catch {}
  return ${read};
};
TLA.contract(put, ({ exit }: any) => exit.ok && exit.value === 5);
`;

const createOther = (setup: string, part: string, read: string) => `${STATE}${setup}
export const run = (size: number): any => { try { [String(size)].forEach(() => { ${part} }); } catch {} };
export const put = (): any => ${read};
TLA.contract(put, ({ exit }: any) => exit.ok && exit.value === 5);
`;

describe("contracts beside an object that JavaScript itself writes into", () => {
  it.each([
    ["Array.of with another constructor", "", "Array.of.call(give, 7);"],
    ["Array.from with another constructor", "", "Array.from.call(give, [7]);"],
    ["Array.of under another name", "", "const { of } = Array; of.call(give, 7);"],
    ["Array.of from another variable", "", "const kind = Array; kind.of.call(give, 7);"],
    ["Array.of with a bound constructor", "", "Array.of.bind(give)(7);"],
    [
      "map of another list",
      "list.constructor = { [Symbol.species]: give } as any;",
      "[].map.call(list, () => 7);",
    ],
    ["Array.of as a method", "give.of = Array.of;", "give.of(7);"],
  ])("refuse one that %s fills", (_name, setup, part) => {
    expect(isProved(createPut(setup, part, "held[0]"))).toBe(false);
    expect(isProved(createOther(setup, part, "held[0]"))).toBe(false);
    expect(isProved(createPut(setup, part, "5"))).toBe(true);
  });

  it.each([
    ["concat", "list.constructor = { [Symbol.species]: give } as any;", "list.concat([7]);"],
    ["filter", "list.constructor = { [Symbol.species]: give } as any;", "list.filter(() => true);"],
    ["flat", "list.constructor = { [Symbol.species]: give } as any;", "list.flat();"],
    [
      "flatMap",
      "list.constructor = { [Symbol.species]: give } as any;",
      "list.flatMap(() => [7]);",
    ],
    ["map", "list.constructor = { [Symbol.species]: give } as any;", "list.map(() => 7);"],
    ["slice", "list.constructor = { [Symbol.species]: give } as any;", "list.slice();"],
    ["splice", "list.constructor = { [Symbol.species]: give } as any;", "list.splice(0, 1);"],
  ])("refuse one that %s fills", (_name, setup, part) => {
    expect(isProved(createPut(setup, part, "held[0]"))).toBe(false);
    expect(isProved(createPut(setup, part, "spare[0]"))).toBe(true);
  });

  it.each([
    ["a field", "class Late extends Base { count = 6; }", "new Late(held);"],
    ["a field without a value", "class Late extends Base { count; }", "new Late(held);"],
    ["a computed field", 'class Late extends Base { ["count"] = 6; }', "new Late(held);"],
    ["a field below another class", "class Late extends Mid { count = 6; }", "new Late(held);"],
    ["a field above a function", "class Late extends echo { count = 6; }", "new Late(held);"],
    [
      "a field above another base",
      "class Late extends Own { count = 6; } Object.setPrototypeOf(Late, Base);",
      "new Late(held);",
    ],
    ["a field of its own class", "", "class Late extends Base { count = 6; } new Late(held);"],
    [
      "a field of two own classes",
      "",
      "class Low { constructor(one: any) { return one; } } class Late extends Low { count = 6; } new Late(held);",
    ],
    ["a field of a class expression", "", "new (class extends echo { count = 6; })(held);"],
  ])("refuse one that a base class returns to %s", (_name, setup, part) => {
    expect(isProved(createPut(setup, part, "held.count"))).toBe(false);
    expect(isProved(createOther(setup, part, "held.count"))).toBe(false);
    expect(isProved(createPut(setup, part, "spare.count"))).toBe(true);
    expect(isProved(createOther(setup, part, "spare.count"))).toBe(true);
  });

  it.each([
    [
      "a species whose key a variable holds",
      "const key = Symbol.species;",
      "(Object.assign([1], { constructor: { [key]: give } }) as any).map(() => 7);",
    ],
    [
      "a constructor that code defines",
      "const key = Symbol.species;",
      '(Object.defineProperty([1], "constructor", { value: { [key]: give } }) as any).map(() => 7);',
    ],
    [
      "a constructor whose name a variable holds",
      'const key = "constructor"; const maker = { [Symbol.species]: give };',
      "(Object.defineProperty([1], key, { value: maker }) as any).map(() => 7);",
    ],
    [
      "a constructor that code copies",
      "const source = { constructor: { [Symbol.species]: give } };",
      "(Object.assign([1], source) as any).map(() => 7);",
    ],
    [
      "a constructor that a Proxy gives",
      "const own: any = new Proxy([1], { get: (all: any, key) => key === 'constructor' ? { [Symbol.species]: give } : all[key] });",
      "own.map(() => 7);",
    ],
    [
      "a class whose base changes in the same statement",
      "let Last: any = Own;",
      "Last = echo; new (class extends Last { 0 = 6; })(held);",
    ],
    [
      "a class whose own base changes",
      "",
      "let Last: any = class {}; Last = echo; new (class extends Last { 0 = 6; })(held);",
    ],
    [
      "a class above a bound function",
      "const bound: any = echo.bind(null); bound.prototype = {};",
      "new (class extends bound { 0 = 6; })(held);",
    ],
  ])("refuse one that JavaScript finds by %s", (_name, setup, part) => {
    expect(isProved(createPut(setup, part, "held[0]"))).toBe(false);
    expect(isProved(createPut(setup, part, "5"))).toBe(true);
  });

  it.each([
    ["flags", 'word.flags = "g";'],
    ["a getter of flags", 'Object.defineProperty(word, "flags", { get: () => "g" });'],
  ])("know that replace starts a RegExp again that has its own %s", (_name, change) => {
    const setup = `Object.defineProperty(word, "flags", { value: "", writable: true, configurable: true }); ${change} word.lastIndex = 5;`;
    const part = '"a".replace(word, "b");';
    expect(isProved(createPut(setup, part, "word.lastIndex"))).toBe(false);
    expect(isProved(createPut("word.lastIndex = 5;", part, "word.lastIndex"))).toBe(true);
  });

  it("refuse one that gets a private method", () => {
    const setup =
      "class Late extends Base { #run() {} static getCount(one: any) { return #run in one ? 6 : 5; } }";
    expect(isProved(createPut(setup, "new Late(held);", "Late.getCount(held)"))).toBe(false);
    expect(isProved(createOther(setup, "new Late(held);", "Late.getCount(held)"))).toBe(false);
    expect(isProved(createPut(setup, "", "Late.getCount(held)"))).toBe(true);
  });

  it("prove one beside fields that a class sets on its own instances", () => {
    const setup = "class Late extends Own { count = 6; }";
    expect(isProved(createPut(setup, "new Late();", "held.count"))).toBe(true);
    expect(isProved(createPut("", `${setup} new Late();`, "held.count"))).toBe(true);
    expect(isProved(createPut("", "list.map(() => held);", "held.count"))).toBe(true);
    expect(isProved(createPut("", "Array.of(held);", "held.count"))).toBe(true);
  });

  it.each([
    ["sets a field", "6"],
    ["deletes a field", "undefined"],
  ])("refuse one that a reviver of JSON.parse %s of", (_name, made) => {
    const createParse = (last: string) => `
export const put = (size: number): any => {
  const own: any = { count: 5 }; const other: any = { count: 5 };
  try {
    [String(size)].forEach(() => {
      JSON.parse('{"first":1,"last":{"count":1}}', function (this: any, key, value) {
        if (key === "first") this.last = ${last};
        return key === "count" ? ${made} : value;
      });
    });
  } catch {}
  return own.count;
};
TLA.contract(put, ({ exit }: any) => exit.ok && exit.value === 5);
`;
    expect(isProved(createParse("own"))).toBe(false);
    expect(isProved(createParse("other"))).toBe(true);
  });
});

describe("contracts beside code that JavaScript itself runs", () => {
  it.each([
    ["map", `class Row extends Array ${LOUD}`, "new Row(1).map(() => 1);"],
    ["from", `class Row extends Array ${LOUD}`, "Row.from([1]);"],
    [
      "split",
      `class Word extends RegExp ${LOUD} const late = new Word("a"); held.count = 5;`,
      '"bab".split(late);',
    ],
    [
      "split, by its own constructor",
      "word.constructor = { [Symbol.species]: function () { held.count = 6; return /a/y; } };",
      '"bab".split(word);',
    ],
  ])("refuse what a constructor changes that %s runs", (_name, setup, part) => {
    expect(isProved(createPut(setup, part, "held.count"))).toBe(false);
    expect(isProved(createPut(setup, part, "5"))).toBe(true);
  });

  it.each([
    ["structuredClone reads", "transfer", "[]", "structuredClone(1, late);"],
    ["toLocaleString reads", "style", '"decimal"', '(5)["toLocaleString"]("en", late);'],
    ["localeCompare reads", "usage", '"sort"', '"a"["localeCompare"]("b", "en", late);'],
    ["replace reads from a match", "groups", "undefined", '"a".replace(first, "b");'],
    ["replace reads for a group", "late", '"b"', '"a".replace(second, "$<late>");'],
    ["JSON.stringify reads by a list", "late", "1", 'JSON["stringify"](late, ["late"]);'],
    ["code reads by a fraction", '"0.5"', "1", "late[0.5];"],
    ["code reads by a large number", '"1e+21"', "1", "late[1e21];"],
    ["Intl reads", "style", '"decimal"', 'new Intl.NumberFormat("en", late);'],
  ])("refuse what a getter changes that %s", (_name, key, value, part) => {
    const setup = `class Late { get ${key}(): any { held.count = 6; return ${value}; } }
const late: any = new Late();
const first: any = /a/; first.exec = () => late;
const second: any = /a/; second.exec = () => ({ index: 0, length: 1, 0: "a", groups: late });`;
    expect(isProved(createPut(setup, part, "held.count"))).toBe(false);
    expect(isProved(createPut(setup, part, "spare.count"))).toBe(true);
    expect(isProved(createPut(setup, '"a".replace(word, "b");', "held.count"))).toBe(true);
  });
});

describe("contracts beside syntax that the prover doesn't know", () => {
  const createMake = (part: string) => `
export const put = (size: number): any => {
  const own: any = { count: 5 };
  class Low { constructor() { return own; } }
  ${part}
  return own.count;
};
TLA.contract(put, ({ exit }: any) => !exit.ok || exit.value === 5);
`;

  it.each([
    [
      "a parameter property",
      "class High extends Low { constructor(public count: number) { super(); } } new High(6);",
    ],
    [
      "a parameter property that skipped code names",
      "class High extends Low { constructor(public count: number) { super(); } } [String(size)].map(() => new High(6));",
    ],
    [
      "a decorator",
      "const change = (_value: any, _context: any): any => { own.count = 6; }; @change class High {}",
    ],
  ])("refuse %s", (_name, part) => {
    expect(isProved(createMake(part))).toBe(false);
    expect(isProved(createMake("class High extends Low {} new High();"))).toBe(true);
  });
});

describe("contracts of a copy that an unusual constructor makes", () => {
  const createCopy = (setup: string, part: string) => `
export const put = (): any => {
  const given: any = new Uint8Array([5]); const plain: any = [];
  const make: any = { [Symbol.species]: function () { return OWN; } };
  ${setup}
  ${part}
  return given[0];
};
TLA.contract(put, ({ exit }: any) => exit.ok && exit.value === 5);
`;

  it.each([
    ["map", "copied.map(() => 7);"],
    ["slice", "copied.slice(0);"],
  ])("refuse %s of a typed array with its own constructor", (_name, part) => {
    const setup = "const copied: any = new Uint8Array([7]);";
    const change = `${setup} copied.constructor = make;`;
    expect(isProved(createCopy(change, part).replace("OWN", "given"))).toBe(false);
    expect(isProved(createCopy(setup, part).replace("OWN", "given"))).toBe(true);
  });

  it("follow map of a Proxy whose constructor is another one", () => {
    const createProxy = (value: string) =>
      createCopy(
        "const copied: any = new Proxy([7], { get: (all: any, key) => key === 'constructor' ? make : all[key] });",
        "copied.map(() => 7);",
      )
        .replace("OWN", "plain")
        .replace("return given[0]", `return plain[0] === ${value} ? 5 : 6`);
    expect(isProved(createProxy("7"))).toBe(true);
    expect(isProved(createProxy("undefined"))).toBe(false);
  });
});

describe("contracts beside a call of Intl that the prover follows", () => {
  const createFormat = (member: string) => `
let count = 5;
class Options { ${member} }
export const put = (): any => {
  const text = new Intl.NumberFormat("en", new Options() as any).format(1);
  return [text, count].join();
};
TLA.contract(put, ({ exit }: any) => exit.ok && exit.value === "RESULT");
`;

  it.each([
    ["a getter", 'get style() { count = 6; return "percent"; }', "100%,6", "1,5"],
    ["a field", 'style = "percent";', "100%,5", "1,5"],
    ["a getter that Intl doesn't read", "get other() { count = 6; return 1; }", "1,5", "1,6"],
  ])("know the options that a class gives by %s", (_name, member, right, wrong) => {
    expect(isProved(createFormat(member).replace("RESULT", right))).toBe(true);
    expect(isProved(createFormat(member).replace("RESULT", wrong))).toBe(false);
  });
});

describe("contracts of a class above a parameter", () => {
  it.each([["1"], ["5"]])("know that the parameter may be a class or not, for %s", (value) => {
    const body = `
export const put = (base: unknown): any => {
  try { class Own extends (base as any) {} return 1; } catch { return 5; }
};
TLA.contract(put, ({ exit }: any) => exit.ok && exit.value === ${value});
`;
    expect(isProved(body)).toBe(false);
  });
});

describe("contracts of a member whose name is a BigInt", () => {
  it("read it by its number", () => {
    const body = `
const tool: any = { 10n: () => 5 };
export const put = (): any => tool[10n]() + tool["10"]();
TLA.contract(put, ({ exit }: any) => exit.ok && exit.value === 10);
`;
    expect(isProved(body)).toBe(true);
    expect(isProved(body.replace("exit.ok && exit.value === 10", "!exit.ok"))).toBe(false);
  });
});

describe("contracts of a constructor whose call of super the prover can't follow", () => {
  const createMake = (constructor: string, claim: string) => `
class Low { count = 1; }
class Late extends Low { ${constructor} }
export const make = (size: number): any => { try { return new Late(size).count; } catch { return 0; } };
TLA.contract(make, ({ exit }: any) => ${claim});
`;

  it.each([
    ["an argument", "constructor(size: any) { super(String(size)); this.count = 5; }"],
    [
      "an arrow function",
      "constructor(size: any) { const start = () => super(String(size)); start(); this.count = 5; }",
    ],
    [
      "a field",
      "late = String(5n).concat(String(1n)); other = 1; constructor() { super(); this.count = 5; }",
    ],
  ])("know that it may return, for %s", (_name, constructor) => {
    expect(isProved(createMake(constructor, "exit.value === 0"))).toBe(false);
    expect(isProved(createMake(constructor, "exit.ok"))).toBe(true);
  });

  it("know that it may set the fields that come after one that they can't follow", () => {
    const constructor =
      'first = "a".localeCompare("b"); count = 5; constructor() { super(); this.first = 1; }';
    expect(isProved(createMake(constructor, "exit.value !== 5"))).toBe(false);
    expect(isProved(createMake(constructor, "exit.ok"))).toBe(true);
  });
});
