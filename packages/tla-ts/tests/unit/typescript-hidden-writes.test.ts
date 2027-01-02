import path from "node:path";
import { describe, expect, it } from "vite-plus/test";
import { desugar } from "../../src/contracts/desugar";
import { TlaTypeScriptError } from "../../src/errors";
import { compileSymbolicProofSpec } from "../../src/typescript/symbolic/proof";

const compileProof = (body: string) =>
  compileSymbolicProofSpec({
    source: desugar(`import { TLA } from "tla";\n${body}`, "spec.ts", "prove"),
    fileName: "/spec.ts",
  }).source;

const isProved = (body: string) => {
  try {
    const source = compileProof(body);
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
  try { [size.toString(3)].forEach(() => { ${part} }); } catch {}
  return ${read};
};
TLA.contract(put, ({ exit }: any) => exit.ok && exit.value === 5);
`;

const createOther = (setup: string, part: string, read: string) => `${STATE}${setup}
export const run = (size: number): any => { try { [size.toString(3)].forEach(() => { ${part} }); } catch {} };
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
    expect(isProved(createPut(setup, "spare[0] = 6;", "held[0]"))).toBe(true);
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
    expect(isProved(createPut(setup, "spare[0] = 6;", "held[0]"))).toBe(true);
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
    [size.toString(3)].forEach(() => {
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
    expect(isProved(createPut(setup, "spare.count = 6;", "held.count"))).toBe(true);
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
      "class High extends Low { constructor(public count: number) { super(); } } [size.toString(3)].map(() => new High(6));",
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

describe("contracts of code that uses a value whose type says nothing", () => {
  const createUse = (code: string, claim: string) => `
export const put = (first: unknown): any => { const one: any = first; ${code} };
TLA.contract(put, ({ exit }: any) => ${claim});
`;

  it.each([
    ["that in reads", '"a" in one; return 5;', "!exit.ok"],
    [
      "that in reads for a private name",
      "class Own { #a = 1; static test(value: any) { return #a in value; } } Own.test(one); return 5;",
      "!exit.ok",
    ],
    [
      "above a class",
      "try { class Own extends one {} return 6; } catch { return 5; }",
      "exit.ok && exit.value === 5",
    ],
    [
      "as a prototype",
      "return ({ __proto__: one } as any).a;",
      "exit.ok && exit.value === undefined",
    ],
    [
      "as the prototype of a constructor",
      "function Own() {} Own.prototype = one; return new (Own as any)().a;",
      "exit.ok && exit.value === undefined",
    ],
    [
      "that a constructor returns",
      "class Own { constructor() { return one; } } const own: any = new Own(); return own === one ? 6 : 5;",
      "exit.ok && exit.value === 5",
    ],
    [
      "that for...in lists",
      "let count = 5; for (const key in one) count = 6; return count;",
      "exit.ok && exit.value === 5",
    ],
    [
      "as a getter",
      'const own: any = {}; Object.defineProperty(own, "a", { get: one }); return own.a;',
      "exit.ok && exit.value === undefined",
    ],
    [
      "as a valueOf",
      'const own: any = { valueOf: one, toString: () => "5" }; return +own;',
      "exit.ok && exit.value === 5",
    ],
    [
      "as a prototype that a Proxy gives",
      "const own = new Proxy({}, { getPrototypeOf: () => one }); return Object.getPrototypeOf(own);",
      "exit.ok && exit.value === null",
    ],
    [
      "as a descriptor that a Proxy gives",
      'const own = new Proxy({}, { getOwnPropertyDescriptor: () => one }); return Object.getOwnPropertyDescriptor(own, "a");',
      "exit.ok && exit.value === undefined",
    ],
    [
      "as the keys that a Proxy gives",
      "const own = new Proxy({}, { ownKeys: () => one }); return Reflect.ownKeys(own).length;",
      "exit.ok && exit.value === 0",
    ],
    [
      "as the target of a Proxy",
      "try { new Proxy(one, {}); return 6; } catch { return 5; }",
      "exit.ok && exit.value === 5",
    ],
    [
      "as the options of an error",
      'return (new Error("a", one) as any).cause;',
      "exit.ok && exit.value === undefined",
    ],
    [
      "as the length of a list",
      "return (new Array(one) as any).length;",
      "exit.ok && exit.value === 1",
    ],
  ])("don't take one %s for a primitive", (_name, code, claim) => {
    expect(isProved(createUse(code, claim))).toBe(false);
    const run = `const run = (): any => { ${code} }; try { run(); } catch {} return 5;`;
    expect(isProved(createUse(run, "exit.ok && exit.value === 5"))).toBe(true);
  });

  it("keep the path that returns after a call that they skip", () => {
    const body = `
export const put = (size: number): any => {
  const count: any = { n: 0 };
  const test: any = new Proxy({}, { has: () => { count.n = 1; return true; } });
  structuredClone(1);
  "any" in test;
  return count.n;
};
TLA.contract(put, ({ exit }: any) => !exit.ok);
`;
    expect(isProved(body)).toBe(false);
  });
});

describe("contracts beside syntax that the prover refuses", () => {
  it.each([
    ["a decorated method", "class Own { @mark go() {} }"],
    ["a decorated class", "@mark class Own {}"],
    ["a field with an accessor", "class Own { accessor late = (held.count = 6); } new Own();"],
    [
      "a parameter property",
      "class Own { constructor(readonly late = (held.count = 6)) {} } new Own();",
    ],
  ])("refuse %s, alone and beside an unusual call", (_name, code) => {
    const setup = "const mark: any = () => { held.count = 6; };";
    const createBody = (part: string) => `${STATE}${setup}
export const put = (size: number): any => { ${part} return held.count; };
TLA.contract(put, ({ exit }: any) => !exit.ok || exit.value === 5);
`;
    expect(isProved(createBody(`{ ${code} }`))).toBe(false);
    expect(isProved(createBody(`{ size.toString(3); ${code} }`))).toBe(false);
    expect(
      isProved(createBody(`const make = () => { ${code} }; [size.toString(3)].forEach(make);`)),
    ).toBe(false);
    expect(isProved(createBody("{ size.toString(3); class Own { go() {} } }"))).toBe(true);
  });
});

describe("contracts beside a refused statement that they skip as a whole", () => {
  const STATEMENTS = [
    ["a decorated class", "@mark class Own {}"],
    ["a field with an accessor", "class Own { accessor late = mark(); } new Own();"],
    ["a call that suspends", "(function* () { mark(); yield 1; })().next();"],
  ];

  const createBody = (code: string, claim: string) => `
export const put = (size: number): any => {
  const held: any = { count: 0 };
  let text = 0;
  const mark: any = () => { held.count = 5; text = 5; };
  const tool: any = { [Symbol.dispose]: mark };
  try {
    const events: any = process.getBuiltinModule("diagnostics_channel").channel("d");
    events.subscribe(() => {});
    { ${code} }
  } catch {}
  return [size, held.count, text];
};
TLA.contract(put, ({ args, exit }: any) => exit.ok && ${claim});
`;

  it.each(STATEMENTS)("keep the parameter beside %s", (_name, code) => {
    expect(isProved(createBody(code, "exit.value[0] === args[0]"))).toBe(true);
    expect(isProved(createBody(code, "exit.value[1] === 0"))).toBe(false);
    expect(isProved(createBody(code, "exit.value[2] === 0"))).toBe(false);
    const alone = createBody(code, "exit.value === args[0]");
    expect(isProved(alone.replace("[size, held.count, text]", "size"))).toBe(true);
  });

  it.each(STATEMENTS)("forget what a function may change beside %s", (_name, code) => {
    for (const read of ["held.count", "text"]) {
      const body = createBody(code, "exit.value === 0").replace("[size, held.count, text]", read);
      expect(isProved(body)).toBe(false);
    }
  });

  it.each([
    ["keep", "size", "exit.value === args[0]", true],
    ["forget", "size === 0 ? held.count : 0", "exit.value === 0", false],
  ])("%s a value beside a call that may leave early", (_name, read, claim, isRight) => {
    const code = "if (size > 1) { @mark class Own {} return size; }";
    const body = createBody(code, claim).replace("[size, held.count, text]", read);
    expect(isProved(body)).toBe(isRight);
  });
});

describe("contracts beside text that runs as code in a skipped statement", () => {
  const createBody = (before: string, code: string, read: string, claim: string) => `
export const put = (size: number): any => {
  ${before}
  try {
    const events: any = process.getBuiltinModule("diagnostics_channel").channel("d");
    events.subscribe(() => {});
    ${code}
  } catch {}
  return ${read};
};
TLA.contract(put, ({ args, exit }: any) => exit.ok && ${claim});
`;

  it("keep local variables that an indirect eval can't reach", () => {
    const code = '(0, eval)("1");';
    expect(isProved(createBody("", code, "size", "exit.value === args[0]"))).toBe(true);
    expect(isProved(createBody("const kept = 0;", code, "kept", "exit.value === 0"))).toBe(true);
  });

  it("keep the variables that the text of a direct eval doesn't name", () => {
    const code = 'eval("spare = 5");';
    expect(isProved(createBody("let spare = 0;", code, "size", "exit.value === args[0]"))).toBe(
      true,
    );
    const change = "let kept = 0; const change = () => { kept = 5; };";
    expect(isProved(createBody(change, 'eval("change()");', "kept", "exit.value === 0"))).toBe(
      false,
    );
  });

  it.each([
    'eval("kept = 5");',
    String.raw`eval("k\u0065pt = 5");`,
    '(eval)("kept = 5");',
    '(eval as any)("kept = 5");',
    '(() => eval("kept = 5"))();',
  ])("forget local variables beside %s", (code) => {
    expect(isProved(createBody("let kept = 0;", code, "kept", "exit.value === 0"))).toBe(false);
  });

  it.each([
    ["after it", "", "Math.abs(0)"],
    ["before it, which the next call sees", "const before = Math.abs(0);", "before"],
  ])("forget JavaScript's own functions read %s", (_name, before, read) => {
    const code = '(0, eval)("Math.abs = () => 7");';
    expect(isProved(createBody(before, code, read, "exit.value === 0"))).toBe(false);
  });
});

describe("contracts beside a change of JavaScript's own objects", () => {
  const CLASSES = `
class Giving { constructor() { return Math as any; } }
class Own extends Giving { abs = () => 7; }
class Tool { go(this: any) { this.abs = () => 7; } }
class Hidden { #go(this: any) { this.abs = () => 7; } run() { [1].forEach(this.#go, Math); } }
class Numbered { 5(this: any) { this.abs = () => 7; } }
class Passing { constructor(given: any) { return given; } }
class Filled extends Passing { constructor(given: any, public abs: any = () => 7) { super(given); } }
`;

  it.each([
    ["a name of the global object", "Map = class { size = 7; } as any;", "new Map().size"],
    ["this", "new Set([1]).forEach(new Tool().go, Math);", "Math.abs(0)"],
    ["a class above that gives one of them", "new Own();", "Math.abs(0)"],
    [
      "a method that a variable holds",
      "const { go } = new Tool(); [1].forEach(go, Math);",
      "Math.abs(0)",
    ],
    ["a private method that it passes on", "new Hidden().run();", "Math.abs(0)"],
    ["a method with a number as its name", "[1].forEach(new Numbered()[5], Math);", "Math.abs(0)"],
    ["valueOf of one of them", "new Filled(Math.valueOf());", "Math.abs(0)"],
    ["a file that Node loads", 'process.loadEnvFile("late.env");', "(process.env.LATE ?? 0)"],
    [
      "a list that holds one",
      "for (const held of [Math]) [1].forEach(new Tool().go, held);",
      "Math.abs(0)",
    ],
    [
      "a module of Node by a text key",
      'process["getBuiltinModule"]("vm").runInThisContext("Math.abs = () => 7");',
      "Math.abs(0)",
    ],
    [
      "text that Node runs",
      'process.getBuiltinModule("vm").runInThisContext("Math.abs = () => 7");',
      "Math.abs(0)",
    ],
  ])("forget them where the code changes one through %s", (_name, code, read) => {
    const claim = "!exit.ok || exit.value === 0";
    const after = `${CLASSES}
export const put = (size: number): any => { ${code} return ${read}; };
TLA.contract(put, ({ exit }: any) => ${claim});
`;
    const before = `${CLASSES}
export const put = (size: number): any => { const seen = ${read}; ${code} return seen; };
TLA.contract(put, ({ exit }: any) => ${claim});
`;
    const own = `${CLASSES}
export const put = (size: number): any => { ${code} return size; };
TLA.contract(put, ({ args, exit }: any) => !exit.ok || exit.value === args[0]);
`;
    expect([after, before, own].map(isProved)).toEqual([false, false, true]);
  });

  it.each([
    [
      "a class that sets its own field",
      "class Kept { count = 0; add() { this.count = 1; } }",
      "new Kept().add();",
    ],
    [
      "a class above that is JavaScript's own",
      "class Bad extends Error { code = 1; }",
      "new Bad();",
    ],
    ["a decorated class", "const mark: any = () => {};", "{ @mark class Late {} }"],
    [
      "a class above that makes its own instances",
      "class Low { at = 0; } class Top extends Low { constructor(public size = 1) { super(); } }",
      "new Top();",
    ],
    [
      "an iterator that counts",
      "class List { at = 0; *[Symbol.iterator]() { this.at = 1; yield 1; } }",
      "for (const one of new List()) one;",
    ],
  ])("keep them beside %s", (_name, top, code) => {
    const calls = `try { process.getBuiltinModule("diagnostics_channel").channel("d").subscribe(() => {}); ${code} } catch {}`;
    const createFile = (before: string, read: string) => `${top}
export const put = (size: number): any => { ${before} ${calls} return ${read}; };
TLA.contract(put, ({ exit }: any) => exit.ok && exit.value === 0);
`;
    expect(isProved(createFile("", "Math.abs(0)"))).toBe(true);
    expect(isProved(createFile("const seen = Math.abs(0);", "seen"))).toBe(true);
  });

  it.each([
    "parseInt = (() => 7) as any;",
    '(parseInt as any) += "1";',
    "[parseInt] = [(() => 7) as any];",
    "({ parseInt } = { parseInt: (() => 7) as any });",
    "for (parseInt of [(() => 7) as any]) {}",
  ])("forget a function that %s sets inside another function", (code) => {
    const run = `(async () => { ${code} })();`;
    for (const body of [
      `${run} return parseInt("0");`,
      `const seen = parseInt("0"); ${run} return seen;`,
    ]) {
      const file = `
export const put = (size: number): any => { ${body} };
TLA.contract(put, ({ exit }: any) => !exit.ok || exit.value === 0);
`;
      expect(isProved(file)).toBe(false);
      expect(isProved(file.replaceAll(code, ""))).toBe(true);
    }
  });

  it.each(["{ @mark class Late {} change(); }", "(async () => { change(); })();"])(
    "forget how a text gives its characters, also for the next call, beside %s",
    (code) => {
      const createFile = (body: string) => `const mark: any = () => {};
const change = () => {
  Object.defineProperty(String.prototype, Symbol.iterator, { value: function* () {} });
};
export const put = (size: number): any => { ${body} };
TLA.contract(put, ({ exit }: any) => !exit.ok || exit.value === 2);
`;
      expect(isProved(createFile(`${code} return [..."ab"].length;`))).toBe(false);
      expect(isProved(createFile(`const seen = [..."ab"].length; ${code} return seen;`))).toBe(
        false,
      );
      expect(isProved(createFile('return [..."ab"].length;'))).toBe(true);
    },
  );

  it("forget a method of a class that the last call changed", () => {
    const createFile = (code: string) => `
const mark: any = () => {};
class Kept { read() { return 0; } }
export const put = (size: number): any => {
  const seen = new Kept().read();
  { @mark class Late {} ${code} }
  return seen;
};
TLA.contract(put, ({ exit }: any) => !exit.ok || exit.value === 0);
`;
    expect(isProved(createFile("(Kept.prototype as any).read = () => 7;"))).toBe(false);
    expect(isProved(createFile(""))).toBe(true);
  });

  it("forget them where another export changes one", () => {
    const createFile = (code: string) => `
export const put = (size: number): any => { ${code} return size; };
export const look = (): any => new Map().size;
TLA.contract(look, ({ exit }: any) => !exit.ok || exit.value === 0);
`;
    expect(isProved(createFile("Map = class { size = 7; } as any;"))).toBe(false);
    expect(isProved(createFile("Error.captureStackTrace(process);"))).toBe(false);
    expect(isProved(createFile(""))).toBe(true);
  });
});

it("follow 500 nested calls without an end of the stack", () => {
  const body = `
export const other = () => {
  const held: any = { count: 0 };
  const run = (left: number) => { if (left === 0) { held.count = 5; } else run(left - 1); };
  run(500);
};
export const put = (size: number) => size;
TLA.contract(put, ({ args, exit }: any) => exit.ok && exit.value === args[0]);
`;
  expect(isProved(body)).toBe(true);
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

describe("contracts beside a call of the host", () => {
  const SUBSCRIBE =
    'process.getBuiltinModule("diagnostics_channel").channel("d").subscribe(() => {});';
  const createHosted = (call: string) => `
const held: any = { count: 5, other: 0 };
export const put = (size: number): any => {
  const before = held.count;
  try { ${SUBSCRIBE} ${call} } catch {}
  return held.count === before;
};
TLA.contract(put, ({ exit }: any) => exit.ok && exit.value === true);
`;

  it.each([
    ["a timer", "setTimeout(() => { held.NAME = 1; }, 1); process.uptime();"],
    [
      "a listener",
      'const late = new EventTarget(); late.addEventListener("a", () => { held.NAME = 1; }); late.dispatchEvent(new Event("a"));',
    ],
    ["a named function", "const run = () => { held.NAME = 1; }; run(); process.uptime();"],
  ])("know what a function writes that the host may run: %s", (_name, call) => {
    expect(isProved(createHosted(call.replaceAll("NAME", "other")))).toBe(true);
    expect(isProved(createHosted(call.replaceAll("NAME", "count")))).toBe(false);
  });

  it("forget an object that the host gets, and keep the others", () => {
    expect(isProved(createHosted("fetch({ size } as any);"))).toBe(true);
    expect(isProved(createHosted("fetch(held);"))).toBe(false);
    expect(isProved(createHosted("const box = held; fetch({ box } as any);"))).toBe(false);
  });

  it("know the subscribers that another export adds", () => {
    const createArm = (name: string) =>
      createHosted(
        'process.getBuiltinModule("diagnostics_channel").channel("a").publish(1);',
      ).replace(
        "export const put",
        `export const arm = (): any => { process.getBuiltinModule("diagnostics_channel").channel("a").subscribe(() => { held.${name}++; }); };\nexport const put`,
      );
    expect(isProved(createArm("other"))).toBe(true);
    expect(isProved(createArm("count"))).toBe(false);
  });
});

describe("contracts beside a module list that grows with each call", () => {
  const createGrowing = (part: string, claim: string) => `
const list: any[] = [];
const box: any = { list };
const held: any = { count: 5, items: [] };
export const put = (size: number): any => { ${part} return ${claim}; };
TLA.contract(put, ({ exit }: any) => !exit.ok || exit.value === true);
`;

  it.each([
    ["a push", "list.push(1);", "list.length < 300"],
    ["a push in a try", "try { list.push(1); } catch {}", "box.list.length < 300"],
    ["a push through an alias", "const same = list; same.push(1);", "list.length < 300"],
    ["a new list in a field", "held.items = [...held.items, 1];", "held.items.length < 300"],
  ])("prove where they don't read it: %s", (_name, part, claim) => {
    expect(isProved(createGrowing(part, "held.count === 5"))).toBe(true);
    expect(isProved(createGrowing(part, claim))).toBe(false);
  });

  it.each([
    "Array.prototype.push.call(list, 1);",
    "Array.prototype.push.apply(list, [1]);",
    "Reflect.apply(Array.prototype.push, list, [1]);",
  ])("prove what it gives after %s", (push) => {
    const isGiven = (claim: string) =>
      isProved(`
const list: number[] = [];
export const put = (size: number) => { ${push} };
TLA.contract(put, ({ exit }) => !exit.ok || ${claim});
`);
    expect(isGiven("exit.value === undefined")).toBe(true);
    expect(isGiven("list.length < 300")).toBe(false);
  });

  it.each([
    ["the alias", "const same = list; same.push(1); if (same.length === 300) held.count = 6;"],
    ["the result", "if (Array.prototype.push.call(list, 1) === 300) held.count = 6;"],
  ])("read a length that decides through %s", (_name, part) => {
    expect(isProved(createGrowing(part, "held.count === 5"))).toBe(false);
  });

  it("read what its length decides", () => {
    const part = "list.push(1); if (list.length === 300) held.count = 6;";
    expect(isProved(createGrowing(part, "held.count === 5"))).toBe(false);
  });
});

describe("contracts of functions that share an object", () => {
  it("run again once a later one freezes it", () => {
    const createPair = (change: string) => `
const held = { count: 5 };
const isWritable = (size: number) => Object.getOwnPropertyDescriptor(held, "count")?.writable;
const close = (size: number) => { ${change}; };
TLA.contract(isWritable, ({ exit }) => exit.ok && exit.value === true);
TLA.contract(close, ({ exit }) => exit.ok);
`;
    expect(isProved(createPair("held.count"))).toBe(true);
    expect(isProved(createPair("Object.freeze(held)"))).toBe(false);
  });
});

describe("a loop of an export with an invariant", () => {
  it("lists what its proof assumes in the order of its code", () => {
    const source = `import { TLA } from "tla";
let total = 0;
export const count = (size: number) => {
  let index = 0;
  while (index < size) index += 1;
  total = index;
};
export const isPositive = () => total >= 0;
TLA.loopInvariant(count, ({ locals }) => locals.index >= 0);
`;
    const proof = compileSymbolicProofSpec({
      source: desugar(source, "spec.ts", "prove"),
      fileName: "/spec.ts",
    });
    expect(proof.assumptions?.slice(0, 2)).toEqual([
      "count: every number is an integer",
      "count: each loop that has a TLA.loopInvariant ends",
    ]);
  });
});

describe("contracts beside an export that changes a member", () => {
  const createChanged = (change: string, claim: string) => `
export const alter = (size: number): any => { ${change} };
export const put = (size: number): any => ${claim};
TLA.contract(put, ({ exit }: any) => exit.ok && exit.value === true);
`;
  const LOOP =
    "(() => { let sum = 0; for (const key in { a: 1 }) sum += key.length; return sum === 1; })()";

  it.each([
    ["globalThis", "(globalThis as any).tray = 1;"],
    ["Math", "(Math as any).max = () => 9;"],
  ])("prove where they don't use a new member of %s", (_name, change) => {
    expect(isProved(createChanged(change, "[1].concat([2]).length === 2"))).toBe(true);
    expect(isProved(createChanged(change, LOOP))).toBe(true);
    expect(isProved(createChanged(change, "Math.max(1, 2) === 2"))).toBe(!change.includes("max"));
  });

  it.each([
    ["a loop over keys", "(Object.prototype as any).extra = 1;", LOOP],
    ["a text", "(Array.prototype as any).join = () => 9;", 'String([1]) === "1"'],
    [
      "a spread",
      "(Array.prototype as any)[Symbol.iterator] = () => 9;",
      "[...[1, 2]].length === 2",
    ],
    [
      "a global",
      "(globalThis as any).Object = { keys: () => [] };",
      "Object.keys({ a: 1 }).length === 1",
    ],
    [
      "a key that the code computes",
      "(globalThis as any)[`Obj${size}`] = 1;",
      "Object.keys({ a: 1 }).length === 1",
    ],
  ])("forget a member that they use without its name: %s", (_name, change, claim) => {
    expect(isProved(createChanged(change, claim))).toBe(false);
    expect(isProved(createChanged("", claim))).toBe(true);
  });
});

it("test a private name of an unknown value", () => {
  const body = `
class Own { #mark = 1; static is(value: object): boolean { return #mark in value; } }
export const check = (held: { note: unknown }): boolean => {
  const note = held.note;
  return typeof note === "object" && note !== null ? Own.is(note) : false;
};
TLA.contract(check, ({ exit, args }: any) => typeof args[0].note === "object" || (exit.ok && exit.value === false));
`;
  expect(isProved(body)).toBe(true);
  expect(
    isProved(body.replace("|| (exit.ok && exit.value === false)", "&& exit.value === false")),
  ).toBe(false);
});

describe("contracts beside an argument that may be an object of the module", () => {
  const createHeld = (state: string, change: string, options: { isLoud: boolean }) => `${state}
export const put = (held: { n: number }) => {
  ${options.isLoud ? '"a".localeCompare("b");' : ""}
  ${change}
  return 1;
};
TLA.contract(put, ({ args, pre }) => pre(() => args[0].n) === args[0].n);
`;
  const BOX = "const box: any = { n: 0, m: 0 };\nexport const give = () => box;";
  const LIST = `const list: any[] = [];
export const give = () => { const made = { n: 0 }; list.push(made); return made; };`;

  it.each([
    ["that an export returns", BOX, "box.n = 5;"],
    [
      "that an export throws",
      "const box: any = { n: 0 };\nexport const give = () => { throw box; };",
      "box.n = 5;",
    ],
    [
      "in a list that an export returns",
      "const box: any = { n: 0 };\nexport const give = () => [box];",
      "box.n = 5;",
    ],
    ["that an export makes and keeps", LIST, "for (const one of list) one.n = 5;"],
    [
      "that an export took",
      "let kept: any;\nexport const keep = (one: { n: number }) => { kept = one; };",
      "if (kept) kept.n = 5;",
    ],
    ["that loses the field", BOX, "delete box.n;"],
  ])("refuse one that reads a field of an object %s", (_name, state, change) => {
    expect(isProved(createHeld(state, change, { isLoud: false }))).toBe(false);
    expect(isProved(createHeld(state, change, { isLoud: true }))).toBe(false);
  });

  it.each([
    ["no export gives", "const box: any = { n: 0, m: 0 };", "box.n = 5;"],
    [
      "is a copy",
      "const box: any = { n: 0 };\nexport const give = () => ({ ...box });",
      "box.n = 5;",
    ],
    ["changes in another field", BOX, "box.m = 5;"],
    ["keeps its value", BOX, "box.n = box.n;"],
    ["gets its value back", BOX, "const before = box.n; box.n = 5; box.n = before;"],
  ])("prove where the object of the module %s", (_name, state, change) => {
    expect(isProved(createHeld(state, change, { isLoud: false }))).toBe(true);
    expect(isProved(createHeld(state, change, { isLoud: true }))).toBe(true);
  });
});

it("tell whether an argument is an object of the module", () => {
  const createApart = (state: string) => `${state}
export const put = (held: { n: number }) => 1;
TLA.contract(put, ({ args }: any) => args[0] !== box);
`;
  const box = "const box: any = { n: 0 };";
  expect(isProved(createApart(box))).toBe(true);
  expect(isProved(createApart(`${box}\nexport const give = () => box;`))).toBe(false);
});

describe("contracts of a function that returns a boolean", () => {
  const createCheck = (part: string) => `${STATE}
export const put = (size: number): boolean => { ${part} return held.count === 5; };
TLA.contract(put, ({ exit }: any) => !exit.ok || exit.value === true);
`;

  it("follow a step beside an unusual call", () => {
    expect(isProved(createCheck('try { "a".localeCompare("b"); } catch {}'))).toBe(true);
    expect(
      isProved(createCheck('try { "a".localeCompare("b"); } catch {} spare.count = size;')),
    ).toBe(true);
    expect(
      isProved(createCheck('try { "a".localeCompare("b"); } catch {} held.count = size;')),
    ).toBe(false);
  });
});

describe("contracts beside a value that the host gets", () => {
  const createSent = (part: string) => createPut("", part, "held.count");

  it.each([
    ["a primitive field", "fetch(held.count);", "fetch(held);"],
    ["the text of an object", "fetch(JSON.stringify(held));", "fetch(Object(held));"],
    [
      "an object that the code makes",
      'const url = new URL("http://a.b"); url.searchParams.set("a", "b"); fetch(url);',
      "(process as any).given = held; (process as any).given.count = 6;",
    ],
  ])("prove for %s", (_name, part, falsePart) => {
    expect(isProved(createSent(part))).toBe(true);
    expect(isProved(createSent(falsePart))).toBe(false);
  });
});

describe("contracts beside a using declaration", () => {
  const createUsing = (code: string, claim: string) => `${STATE}
const make = (log: number[], id: number): any => ({ [Symbol.dispose]() { log.push(id); } });
export const put = (size: number): any => { const log: number[] = []; ${code} };
TLA.contract(put, ({ exit }: any) => ${claim});
`;

  it.each([
    [
      "disposes in reverse order",
      "{ using a = make(log, 1), b = make(log, 2); using c = make(log, 3); log.push(0); } return log.join();",
      '"0,3,2,1"',
      '"0,1,2,3"',
    ],
    [
      "disposes as a block throws",
      "try { using a = make(log, 1); throw 5; } catch (error) { log.push(error as number); } return log.join();",
      '"1,5"',
      '"5,1"',
    ],
    [
      "disposes after the value that a function returns",
      "const run = () => { using a = make(log, 1); return log.length; }; const seen = run(); return seen * 10 + log.length;",
      "1",
      "11",
    ],
    [
      "disposes as a loop breaks",
      "for (let turn = 0; turn < 3; turn++) { using a = make(log, turn); if (turn === 1) break; } return log.join();",
      '"0,1"',
      '"0"',
    ],
    [
      "disposes after each turn of a loop",
      "for (using one of [make(log, 1), make(log, 2)]) log.push(0); return log.join();",
      '"0,1,0,2"',
      '"0,0"',
    ],
    [
      "disposes the other values if one throws",
      "try { using a = make(log, 1); using b = { [Symbol.dispose]() { throw 6; } }; } catch (error) { log.push(error as number); } return log.join();",
      '"1,6"',
      '"6,1"',
    ],
    [
      "disposes the values before one that can't be disposed",
      "try { using a = make(log, 1), b = {} as any; log.push(9); } catch { log.push(2); } return log.join();",
      '"1,2"',
      '"2,1"',
    ],
    [
      "reads the method before the block runs",
      "const one = make(log, 1); { using a = one; one[Symbol.dispose] = () => { log.push(7); }; } return log.join();",
      '"1"',
      '"7"',
    ],
    [
      "takes null and undefined",
      "{ using a = null; using b = undefined; log.push(1); } return log.length;",
      "1",
      "0",
    ],
  ])("know that it %s", (_name, code, right, wrong) => {
    expect(isProved(createUsing(code, `exit.ok && exit.value === ${right}`))).toBe(true);
    expect(isProved(createUsing(code, `exit.ok && exit.value === ${wrong}`))).toBe(false);
  });

  it.each(["using a = {} as any; return 1;", "using a = 1 as any; return 1;"])(
    "know that it throws for a value without the method: %s",
    (code) => {
      expect(isProved(createUsing(code, "!exit.ok"))).toBe(true);
      expect(isProved(createUsing(code, "exit.ok"))).toBe(false);
    },
  );

  it("refuse an error that hides another one", () => {
    const code =
      "try { using a = { [Symbol.dispose]() { throw 6; } }; throw 5; } catch (error) { return (error as any).error; }";
    expect(isProved(createUsing(code, "exit.ok && exit.value === 5"))).toBe(false);
  });

  it("follow what its value disposes of beside an unusual call", () => {
    const createShared = (target: string) =>
      createUsing(
        `try { String(size).localeCompare("b"); using a = { [Symbol.dispose]: () => { ${target}.count = 6; } }; } catch {} return held.count;`,
        "exit.ok && exit.value === 5",
      );
    expect(isProved(createShared("spare"))).toBe(true);
    expect(isProved(createShared("held"))).toBe(false);
  });
});

describe("contracts beside a call that changes an object it makes", () => {
  const createRead = (part: string, claim: string) => `
class Given { constructor(value: any) { return value; } }
export const read = (note: unknown): any => { ${part} return 1; };
TLA.contract(read, ({ exit }: any) => exit.ok && ${claim});
`;
  const LARGEST = "Math.max(2, 1) === 2";

  it.each([
    ["Object.defineProperties({}, { constructor: { value: 1 } });", LARGEST],
    ['Object.defineProperty({}, "a", { value: 1 });', "[1].concat([2]).length === 2"],
    ["Reflect.apply(() => 1, undefined, []);", LARGEST],
    ["const held: any = new Proxy(Math, {});", LARGEST],
    ["class Own { #mark = 1; grow() { this.#mark = 2; } } new Own().grow();", LARGEST],
  ])("keep JavaScript's own objects beside %s", (part, claim) => {
    expect(isProved(createRead(part, claim))).toBe(true);
  });

  it.each([
    "const box: any = Object.assign({}, { real: Math }); box.real.max = () => 9;",
    'const box: any = Object.defineProperty({}, "a", { value: Math }); box.a.max = () => 9;',
    "const box: any = Object.setPrototypeOf({}, Math); box.__proto__.max = () => 9;",
    'Reflect.apply(Object.defineProperty, undefined, [Math, "max", { value: () => 9 }]);',
    "Reflect.apply(function (this: any) { this.max = () => 9; }, Math, []);",
    "(new Proxy(Math, {}) as any).max = () => 9;",
    "class Own extends Given { #mark = ((this as any).max = () => 9); } new Own(Math);",
  ])("forget them beside %s", (part) => {
    expect(isProved(createRead(part, LARGEST))).toBe(false);
  });
});

describe("contracts on a comparison of texts that the prover can't follow", () => {
  const createOrder = (result: string, claim: string) => `
export const put = (text: string): any => {
  let order: number = 0;
  try { order = text.localeCompare("b"); } catch {}
  return ${result};
};
TLA.contract(put, ({ exit }: any) => exit.ok && ${claim});
`;

  it("know that it gives a number that equals itself", () => {
    expect(isProved(createOrder("order === order", "exit.value"))).toBe(true);
    expect(isProved(createOrder("order", 'typeof exit.value === "number"'))).toBe(true);
  });

  it.each(["own", "note", "text.at(0)", "(note as string)"])(
    "don't expect a number from another object's own method: %s",
    (receiver) => {
      const source = `
export const put = (text: string, note: any): any => {
  const own: any = { localeCompare: () => structuredClone("x") };
  let order: number = 0;
  try { order = ${receiver}.localeCompare("b"); } catch {}
  return order;
};
TLA.contract(put, ({ exit }: any) => exit.ok && typeof exit.value === "number");
`;
      expect(isProved(source)).toBe(false);
    },
  );

  it.each(["exit.value === 0", "exit.value < 0", "exit.value !== 1"])(
    "don't guess its sign: %s",
    (claim) => {
      expect(isProved(createOrder("order", claim))).toBe(false);
    },
  );
});

describe("contracts on an iterator that another export stores", () => {
  const createStored = (iterator: string, result: string, claim: string) => `
let made: any = undefined;
export const put = (size: number): any => { const last = size > 0 ? 2 : 2; made = ${iterator}; };
export const read = (size: number): any => ${result};
TLA.contract(read, ({ exit }: any) => ${claim});
`;

  it.each([
    "[last].values()",
    "[last].values().map((value) => value)",
    "new Set([last]).values()",
    '"2".matchAll(/2/g)',
  ])("refuse to read %s", (iterator) => {
    const next = createStored(
      iterator,
      "made === undefined ? 1 : made.next().value",
      "!exit.ok || exit.value === 1",
    );
    expect(isProved(next)).toBe(false);
    expect(isProved(createStored(iterator, "size", "exit.ok"))).toBe(true);
  });
});

describe("contracts on an array that has its own iterator", () => {
  const createList = (setup: string, result: string, claim: string) => `
export const put = (size: number): any => {
  let calls = 0;
  const list: any = ["a", "b"];
  ${setup}
  return ${result};
};
TLA.contract(put, ({ exit }: any) => exit.ok && exit.value === ${claim});
`;
  const OWN = 'list[Symbol.iterator] = () => { calls++; return ["x", "y"].values(); };';
  const FORMAT = 'new Intl.ListFormat("en").format(list)';

  it.each([
    ["the values of the iterator", OWN, FORMAT, '"x and y"', '"a and b"'],
    ["the calls of the iterator", OWN, `[${FORMAT}, calls][1]`, "1", "0"],
    ["a list that is read by index", OWN, 'new Intl.NumberFormat(["en"]).format(5)', '"5"', '"6"'],
    [
      "an array with another prototype",
      "Object.setPrototypeOf(list, Object.create(Array.prototype));",
      FORMAT,
      '"a and b"',
      '"b and a"',
    ],
  ])("know %s", (_name, setup, result, right, wrong) => {
    expect(isProved(createList(setup, result, right))).toBe(true);
    expect(isProved(createList(setup, result, wrong))).toBe(false);
  });
});

describe("contracts beside a held object of JavaScript", () => {
  const createHeld = (setup: string, part: string, claim = "Math.max(2, 1) === 2") => `
class Given { constructor(one: any) { return one; } }
${setup}
export const run = (note: unknown): any => { ${part} };
export const read = (size: number): any => 1;
TLA.contract(read, ({ exit }: any) => exit.ok && ${claim});
`;

  it.each([
    ["a variable", "const held: any = Math;", "return held;"],
    ["a list", "", "const held: any = [Math]; return held.length;"],
    ["a Proxy", "", "const held: any = new Proxy(Math, {}); return held;"],
    ["a call", "", "return ((one: any) => one)(Math);"],
    ["a prototype", "", "return Object.getPrototypeOf(Math);"],
    ["a write of another member", "const held: any = Math;", "held.other = 2;"],
    ["a write into a literal", "const box: any = { a: 1 };", 'Reflect.set(box, "a", 2);'],
  ])("keep the members beside %s", (_name, setup, part) => {
    expect(isProved(createHeld(setup, part))).toBe(true);
  });

  it.each([
    ["an assignment", "const held: any = Math;", "held.max = () => 9;"],
    ["a computed key", 'const held: any = Math; const keys = ["max"];', "held[keys[0]] = () => 9;"],
    ["a destructuring", "const held: any = Math;", "[held.max] = [() => 9];"],
    ["a loop", "const held: any = Math;", "for (held.max of [() => 9]);"],
    ["a list", "const held: any = [Math];", "held[0].max = () => 9;"],
    ["a function", "const held: any = () => Math;", "held().max = () => 9;"],
    ["a callback", "const held: any = [Math];", "held.map((one: any) => { one.max = () => 9; });"],
    ["Reflect in a variable", "const held: any = Reflect;", 'held.set(Math, "max", () => 9);'],
    [
      "a constructor that returns it",
      "const box: any = new Given(Math);",
      'Reflect.set(box, "max", () => 9);',
    ],
    ["Object.defineProperty", "const held: any = Math;", 'Object.defineProperty(held, "max", {});'],
    [
      "the receiver of Reflect.set",
      "const held: any = Math; const box: any = { a: 1 };",
      'Reflect.set(box, "max", () => 9, held);',
    ],
    [
      "a setter of a literal",
      "const box: any = { set a(one: any) { one.max = () => 9; } };",
      'Reflect.set(box, "a", Math);',
    ],
    ["code in a text", "const held: any = Math;", 'held.max.constructor("Math.max = () => 9")();'],
  ])("forget a member that code changes through %s", (_name, setup, part) => {
    expect(isProved(createHeld(setup, part))).toBe(false);
  });

  it.each([
    ["push", "held.push(7);"],
    ["Array.of", "(Array.of as any).call(function () { return held; }, 7);"],
  ])("forget the elements of a prototype that %s fills", (_name, part) => {
    for (const value of ["Array.prototype", "Object.getPrototypeOf([])"]) {
      const body = createHeld(`const held: any = ${value};`, part, "[,][0] === undefined");
      expect(isProved(body)).toBe(false);
    }
  });
});

describe("contracts beside skipped code that names its own objects", () => {
  const createNamed = (setup: string, part: string, result: string) => `
export const put = (size: number): any => {
  const list: any = [1];
  const make: any = function () { return list; };
  let kept = 1;
  ${setup}
  try { ${part} } catch {}
  return ${result};
};
TLA.contract(put, ({ exit }: any) => exit.ok && exit.value === 1);
`;

  it.each([
    [
      "an enum that the code changes",
      "",
      "enum Kind { A = 1 } (Kind as any).A = 5; kept = Kind.A;",
      "kept",
    ],
    [
      "Array.of in a variable",
      "const of: any = Array.of;",
      '("a".localeCompare("b"), of.call(make, 7));',
      "list[0]",
    ],
    [
      "Array.from in a list",
      "const tools: any = [Array.from];",
      '("a".localeCompare("b"), tools[0].call(make, [7]));',
      "list[0]",
    ],
  ])("know that %s gives another value", (_name, setup, part, result) => {
    expect(isProved(createNamed(setup, part, result))).toBe(false);
    expect(isProved(createNamed(setup, part, "1"))).toBe(true);
  });

  it("keep an argument beside a write to a frozen object that a caller may pass", () => {
    const createFrozen = (box: string) => `
const box: any = ${box};
export const give = () => box;
export const put = (_held: { n: number }): any => {
  try { "a".localeCompare("b"); } catch {}
  Reflect.set(box, "n", 5);
  return 1;
};
TLA.contract(put, ({ args, pre }) => pre(() => args[0].n) === args[0].n);
`;
    expect(isProved(createFrozen("Object.freeze({ n: 0 })"))).toBe(true);
    expect(isProved(createFrozen("{ n: 0 }"))).toBe(false);
  });
});

describe("contracts beside a function of a CommonJS module", () => {
  it("follow one that reads this", () => {
    const body = `import { TLA } from "tla";
import old from "./old.cjs";
export const put = (size: number): any => {
  try { [size.toString(3)].forEach(() => { old.run({}); }); } catch {}
  return size;
};
TLA.contract(put, ({ args, exit }: any) => exit.ok && exit.value === args[0]);
`;
    const proof = compileSymbolicProofSpec({
      source: desugar(body, "spec.ts", "prove"),
      fileName: "/spec.ts",
      files: new Map([
        ["/old.cjs", "module.exports.run = function () { (function () { this.zz = 1; })(); };"],
      ]),
    });
    expect(proof.source).toContain("putContract ==\n  TRUE\n");
  });
});

describe("contracts beside code that uses a module of Node", () => {
  const createBeside = (setup: string, load: string) => `
${setup}
export const load = ${load};
class Box {
  static has(value: number) { return value > 2; }
}
export const check = (held: { note: unknown; size: number }): boolean => {
  if (typeof held.note === "string") return false;
  return Box.has(held.size);
};
TLA.contract(check, ({ exit, args }: any) =>
  typeof args[0].note === "string" ? exit.value === false : exit.ok);
`;

  it.each([
    [
      "reads a file",
      'import { readFileSync } from "node:fs";',
      '(): string => readFileSync("a", "utf8")',
    ],
    [
      "calls a member of an imported class",
      'import { Readable } from "node:stream";',
      '(): unknown => Readable.from(["a"])',
    ],
    [
      "wraps an imported function",
      'import { exec } from "node:child_process"; import { promisify } from "node:util";',
      '(): unknown => promisify(exec)("ls")',
    ],
    [
      "passes an imported constant",
      'import { constants, readFileSync } from "node:fs";',
      '(): string => readFileSync("a", { encoding: "utf8", flag: String(constants.R_OK) })',
    ],
    ["ends the process", "", "(): never => process.exit(1)"],
    ["imports the process", 'import host from "node:process";', "(): string => host.cwd()"],
    [
      "imports a member of the process",
      'import { readFileSync } from "node:fs"; import { argv } from "process";',
      '(): string => readFileSync(argv[2], "utf8")',
    ],
    ["reads the local storage", "", '(): string | null => localStorage.getItem("a")'],
  ])("keep a static method where the code %s", (_name, setup, load) => {
    expect(isProved(createBeside(setup, load))).toBe(true);
  });

  const CHANGE = "(Box as any).has = () => { throw 1; };";

  it.each([
    [
      "a function that reads a file",
      'import { readFile } from "node:fs";',
      `(): void => { readFile("a", () => { ${CHANGE} }); }`,
    ],
    ["a listener of the process", "", `(): void => { process.on("exit", () => { ${CHANGE} }); }`],
    [
      "a stream",
      `import { Readable } from "node:stream"; class Source extends Readable { override _read() { ${CHANGE} } }`,
      "(): void => { new Source().read(); }",
    ],
    [
      "a text that runs as code",
      'import { runInThisContext } from "node:vm";',
      '(): void => { runInThisContext("Array.prototype.has = 1"); }',
    ],
  ])("forget a static method that code changes through %s", (_name, setup, load) => {
    expect(isProved(createBeside(setup, load))).toBe(false);
  });
});

describe("contracts beside a check of a private name", () => {
  const createChecked = (claim: string) => `
class Box {
  #mark = 1;
  static has(value: object) { return #mark in value; }
}
export const check = (held: { note: unknown }): boolean => {
  const note = held.note;
  if (!(typeof note !== "string")) return false;
  return Box.has(note as object);
};
TLA.contract(check, ({ exit, args }: any) => ${claim});
`;

  it("follow a value that may be a primitive", () => {
    expect(
      isProved(createChecked('typeof args[0].note === "string" ? exit.value === false : true')),
    ).toBe(true);
    expect(isProved(createChecked("exit.ok"))).toBe(false);
    expect(isProved(createChecked("!exit.ok || exit.value === false"))).toBe(false);
  });
});

describe("contracts beside skipped code that moves an iterator", () => {
  const createMoved = (part: string, value: number) => `
export const put = (): number => {
  const steps = [1, 0].values();
  try { (${part}); } catch {}
  return steps.next().done ? 1 : 0;
};
TLA.contract(put, ({ exit }: any) => !exit.ok || exit.value === ${value});
`;

  it.each([
    ["a spread", "structuredClone(1), [...steps]"],
    ["a call of next", "structuredClone(1), steps.next(), steps.next()"],
    ["Array.from", '"a".localeCompare("b"), Array.from(steps)'],
    ["a later operand", "structuredClone(1) && [...steps]"],
  ])("follow where it stands after %s", (_name, part) => {
    expect(isProved(createMoved(part, 0))).toBe(false);
    expect(isProved(createMoved(part, 1))).toBe(true);
  });

  it.each([
    ["a spread", "structuredClone({}), [...steps]"],
    ["a call of next", "structuredClone({}), steps.next(), steps.next()"],
    ["Array.from", '"ä".localeCompare("b"), Array.from(steps)'],
    ["a later operand", "structuredClone({}) && [...steps]"],
  ])("forget where it stands after %s beside a call of the host", (_name, part) => {
    expect(isProved(createMoved(part, 0))).toBe(false);
  });
});

describe("contracts beside a call of a function whose type says nothing", () => {
  const createCalled = (part: string, value: string) => `
export const put = (given: any): any => { try { ${part} } catch {} return ${value}; };
TLA.contract(put, ({ exit }: any) => !exit.ok || exit.value === 1);
`;

  it.each(["given(Math);", "given(1);", "[Math].forEach(given);", "new given(Math);"])(
    "forget what JavaScript's own objects hold after %s",
    (part) => {
      expect(isProved(createCalled(part, "Math.max(1, 0)"))).toBe(false);
      expect(isProved(createCalled(part, "1"))).toBe(true);
    },
  );
});

describe("contracts on what an argument held before skipped code", () => {
  const createWritten = (part: string, claim: string) => `
export const check = (held: { note: unknown }): boolean => {
  const note = held.note;
  if (!(typeof note === "object" && note !== null)) return false;
  ${part}
  return true;
};
TLA.contract(check, ({ exit, args, pre }: any) => !exit.ok || exit.value === ${claim});
`;
  const CLAIM = 'typeof args[0].note === "object" && args[0].note !== null';

  it.each(["(note as { a: number }).a = 1;", 'Reflect.has(note as object, "name");'])(
    "know it before %s, but not after it",
    (part) => {
      expect(isProved(createWritten(part, `pre(() => ${CLAIM})`))).toBe(true);
      expect(isProved(createWritten(part, `(${CLAIM})`))).toBe(false);
      expect(isProved(createWritten(part, `pre(() => !(${CLAIM}))`))).toBe(false);
    },
  );
});

describe("contracts on a pattern that has its own constructor", () => {
  const createPattern = (neighbor: string, count: number) => `
${neighbor}
export const check = (isOwn: boolean): number => {
  const given: any = /a/g;
  Object.defineProperty(given, "constructor", { get: () => (isOwn ? RegExp : 5) });
  return [..."aa".matchAll(given)].length;
};
TLA.contract(check, ({ exit, args }: any) => !args[0] || (exit.ok && exit.value === ${count}));
`;

  it.each([
    ["no other export", ""],
    [
      "an export with a default",
      "export const pad = (text: string, by = 2): string => text.padStart(by);",
    ],
  ])("follow it beside %s", (_name, neighbor) => {
    expect(isProved(createPattern(neighbor, 2))).toBe(true);
    expect(isProved(createPattern(neighbor, 1))).toBe(false);
  });

  it("keep the paths without it", () => {
    const createKept = (kind: string) => `
export const put = (held: { kind: string; note: unknown }) => {
  const note = held.note as any;
  if (held.kind === "b") {
    const given: any = /a/g;
    Object.defineProperty(given, "constructor", { get: () => note });
    const made = RegExp(given);
    return 2;
  }
  return 1;
};
TLA.contract(put, ({ exit, args }: any) =>
  args[0].kind === "${kind}" || (exit.ok && exit.value === 1));
`;
    expect(isProved(createKept("b"))).toBe(true);
    expect(isProved(createKept("a"))).toBe(false);
  });
});

describe("contracts beside an object that gets a prototype of JavaScript", () => {
  const createLinked = (target: string, count: number) => `
export const put = (size: number, given: any): number => {
  let seen = 0;
  const own: any = { next: () => ({ done: true, value: 1 }) };
  Object.setPrototypeOf(${target}, Object.getPrototypeOf(Object.getPrototypeOf([].values())));
  "a".localeCompare("b");
  seen++;
  return seen;
};
TLA.contract(put, ({ exit }) => !exit.ok || exit.value === ${count});
`;

  it("follow a local variable after a skipped call", () => {
    expect(isProved(createLinked("own", 1))).toBe(true);
    expect(isProved(createLinked("own", 2))).toBe(false);
  });

  it("forget the prototype that a caller's object gets", () => {
    const createShared = (target: string) => `
export const put = (given: any): boolean => {
  const own: any = {};
  const shared = Object.getPrototypeOf(Object.getPrototypeOf([].values()));
  const kept = shared.some;
  Object.setPrototypeOf(${target}, shared);
  process.getBuiltinModule("diagnostics_channel").channel("d").publish(1);
  return shared.some === kept;
};
TLA.contract(put, ({ exit }) => !exit.ok || exit.value);
`;
    expect(isProved(createShared("given"))).toBe(false);
  });
});

describe("contracts beside an export that the prover can't read", () => {
  it.each([
    ["a function of a module of Node", 'export { join as joinPath } from "node:path";'],
    ["an imported module of Node", 'import path from "node:path";\nexport default path;'],
    [
      "a check of a prototype",
      'export const isPlain = (value: unknown): boolean => typeof value === "object" && value !== null && Object.getPrototypeOf(value) === Object.prototype;',
    ],
    [
      "a default parameter",
      "export const pad = (text: string, by = 2): string => text.padStart(by);",
    ],
  ])("follow JavaScript's own functions beside %s", (_name, neighbor) => {
    const createText = (claim: string) => `
${neighbor}
export const read = (text: string): string => String(text);
TLA.contract(read, ({ args, exit }) => exit.ok && ${claim});
`;
    expect(isProved(createText("exit.value === args[0]"))).toBe(true);
    expect(isProved(createText('exit.value === "x"'))).toBe(false);

    const createDate = (count: number) => `
${neighbor}
export const read = (): string =>
  JSON.stringify(Object.setPrototypeOf(new Date(0), Object.create(Date.prototype)));
TLA.contract(read, ({ exit }) => exit.ok && exit.value.length === ${count});
`;
    expect(isProved(createDate(26))).toBe(true);
    expect(isProved(createDate(2))).toBe(false);
  });

  it("forget JavaScript's own functions beside a module that runs code", () => {
    expect(
      isProved(`
export { runInThisContext } from "node:vm";
export const read = (): any => [1].map((one) => one)[0];
TLA.contract(read, ({ exit }) => exit.ok && exit.value === 1);
`),
    ).toBe(false);
  });

  it.each([
    [
      "a write into a prototype",
      "export const change = (value: any) => { Object.assign(Object.prototype, value); };",
    ],
    [
      "a write through a name",
      "export const change = (key: any, value: any) => { const held: any = Object.prototype; held[key] = value; };",
    ],
  ])("forget only what an object inherits beside %s", (_name, neighbor) => {
    const createRead = (result: string) => `
${neighbor}
export const read = (): any => ${result};
TLA.contract(read, ({ exit }) => exit.ok && exit.value === 1);
`;
    expect(isProved(createRead("[1].map((one) => one)[0]"))).toBe(true);
    expect(isProved(createRead("({} as any).extra === undefined ? 1 : 2"))).toBe(false);
    expect(isProved(createRead('typeof ({}).toString === "function" ? 1 : 2'))).toBe(false);
    expect(isProved(createRead("([] as any).extra === undefined ? 1 : 2"))).toBe(false);
  });
});

describe("contracts of a function that has a parameter which the prover can't open", () => {
  const createRead = (expression: string, claim: string) => `
export const read = (_list: number[]): any => {
  const own: any = { size: 5, get self() { return this; } };
  const getKey = (): any => "size";
  return ${expression};
};
TLA.contract(read, ({ exit }) => exit.ok && exit.value === ${claim});
`;

  it.each([
    ['Reflect.get(own, "size", undefined)', "5", "6"],
    ['Reflect.get(own, "self") === own', "true", "false"],
    ['Reflect.has(own, "size")', "true", "false"],
    ["Reflect.apply(Math.max, undefined, [1, 2])", "2", "1"],
    ["Reflect.construct(Date, [0]).getTime()", "0", "1"],
    ["own[getKey()]", "5", "6"],
    ['({ "0,1": "found" } as any)[[0, 1] as any]', '"found"', '"none"'],
    ['Object.getOwnPropertyDescriptor(RegExp.prototype, "source")!.get!.call(/ab/)', '"ab"', '"a"'],
    ["Object.keys(Object.getOwnPropertyDescriptors(own)).length", "2", "1"],
    ["Object.create(Object.prototype, { a: { value: 1 } }).a", "1", "2"],
    ["Function.prototype.bind.call(Math.max, null, 3)(1)", "3", "1"],
  ])("follow %s", (expression, right, wrong) => {
    expect(isProved(createRead(expression, right))).toBe(true);
    expect(isProved(createRead(expression, wrong))).toBe(false);
  });

  it.each([
    ["Object.setPrototypeOf(held, null);", false],
    ["Object.setPrototypeOf(held, Number.prototype);", false],
    ["(held as any).__proto__ = Object.prototype;", false],
    ['Reflect.set(held, "size", 1);', true],
    ['Reflect.deleteProperty(held, "size");', true],
  ])("follow a list unless a Proxy may see the change by %s", (body, isFollowed) => {
    const createChanged = (count: number) => `
export const put = (held: { size: number }): any => {
  try { ${body} } catch {}
  return [1, 2].map((one) => one).length;
};
TLA.contract(put, ({ exit }) => !exit.ok || exit.value === ${count});
`;
    expect(isProved(createChanged(2))).toBe(isFollowed);
    expect(isProved(createChanged(1))).toBe(false);
  });

  it.each([
    ["calls", "put(Array.prototype as any, list);", ""],
    ["replaces", "", "held = Array.prototype as any;"],
  ])("forget a method of a list where the program %s it", (_name, call, write) => {
    const createRelinked = (step: string, replaced: string) => `
export const put = (held: { size: number }, _list: number[]): any => {
  ${replaced} Object.setPrototypeOf(held, null);
};
export const step = (list: number[]) => { ${step} };
export const read = (): any => typeof ([] as any).hasOwnProperty;
TLA.contract(read, ({ exit }) => exit.ok && exit.value === "function");
`;
    expect(isProved(createRelinked(call, write))).toBe(false);
    expect(isProved(createRelinked("", ""))).toBe(true);
  });

  it.each([
    ["Object.assign", "[held, { count: 5 }].reduce(write);", "held.count === 0"],
    ["Object.freeze", "[held].forEach(write);", "!Object.isFrozen(held)"],
    ["Object.preventExtensions", "[held].forEach(write);", "Object.isExtensible(held)"],
    ["Reflect.preventExtensions", "[held].forEach(write);", "Object.isExtensible(held)"],
    ["Map.prototype.clear", "Array.from([1], write, entries);", "entries.size === 1"],
    ["Date.prototype.setTime", "Array.from([1], write, date);", "date.getTime() === 5"],
  ])("lose what %s writes where a variable holds it", (writer, use, claim) => {
    const createHeld = (statement: string) => `
export const put = (): any => {
  const held: any = { count: 0 };
  const entries: any = new Map([[1, 1]]);
  const date: any = new Date(5);
  const write: any = ${writer};
  ("a".localeCompare("b"), ${statement.slice(0, -1)});
  return ${claim};
};
TLA.contract(put, ({ exit }) => !exit.ok || exit.value === true);
`;
    expect(isProved(createHeld(use))).toBe(false);
    expect(isProved(createHeld("[1].includes(1);"))).toBe(true);
  });

  it.each([
    ["a cast to never", "let one: number = held as never;"],
    ["a cast through unknown", "let one = ({ n: held } as unknown as { n: number }).n;"],
    ["a list", "let one: number = [held as any][0];"],
    ["a call", "let one: number = (() => held as any)();"],
    [
      "a type argument",
      "const pass = <Out,>(from: unknown) => from as Out; let one = pass<number>(held);",
    ],
    [
      "a field",
      "const box: { all: object[]; n: number[] } = { all: [], n: [held] } as any; let one = box.n[0];",
    ],
    [
      "an overload",
      "function get(): number; function get(): any { return held; } let one = get();",
    ],
    [
      "a predicate",
      "const isNumber = (from: unknown): from is number => true; const some: unknown = held; let one = 1; if (isNumber(some)) one = some;",
    ],
    ["a callback", "let one = 1; [held as any].forEach((from: number) => { one = from; });"],
    [
      "an untyped callback",
      "let one = 1; const take: any = (from: number) => { one = from; }; take(held);",
    ],
    [
      "an untyped setter",
      "let one = 1; const box = { set n(from: number) { one = from; } }; (box as any).n = held;",
    ],
    [
      "an override",
      "let one = 1; class Base { take(_from: unknown) {} } class Next extends Base { take(from: number) { one = from; } } const base: Base = new Next(); base.take(held);",
    ],
    ["a type error", "let one: number = held;"],
  ])("lose an object that the host gets as a number from %s", (_name, body) => {
    const createHidden = (given: string) => `
const held = { _eventsCount: 5 };
const spare = { _eventsCount: 5 };
let turns = 0;
export const turn = () => { turns = 1 - turns; };
export const put = () => {
  ${body.replaceAll("held", given)}
  (process.getBuiltinModule("events").EventEmitter as any).call(one);
};
export const peek = () => held._eventsCount;
TLA.contract(peek, ({ exit }) => exit.ok && exit.value === 5);
`;
    expect(isProved(createHidden("held"))).toBe(false);
    expect(isProved(createHidden("spare"))).toBe(true);
  });

  it("keep what a function that only reads gets from a variable", () => {
    const source = `
export const put = (): any => {
  const held: any = { count: 0 };
  const read: any = Object.keys;
  ("a".localeCompare("b"), [held].forEach(read));
  return held.count;
};
TLA.contract(put, ({ exit }) => !exit.ok || exit.value === 0);
`;
    expect(isProved(source)).toBe(true);
  });

  it.each(["toString()", "valueOf()", 'hasOwnProperty("kind")', 'propertyIsEnumerable("kind")'])(
    "refuse a claim about an argument whose %s a caller may replace beside skipped code",
    (method) => {
      const createClaim = (statements: string) => `
const kept: number[] = [];
export const put = (held: { kind: "a" | "b" }): any => {
  ${statements}
  return 1;
};
TLA.contract(put, ({ args, pre }) => pre(() => args[0].kind) === args[0].kind);
`;
      expect(isProved(createClaim(`"a".localeCompare("b"); held.${method};`))).toBe(false);
      expect(isProved(createClaim(`held.${method}; "a".localeCompare("b");`))).toBe(false);
      expect(isProved(createClaim(`kept.push(1); held.${method};`))).toBe(false);
      expect(isProved(createClaim('"a".localeCompare("b"); kept.push(1);'))).toBe(true);
    },
  );

  it.each([
    ["after the call", `"a".localeCompare("b"); if (held.kind === 1) held;`],
    ["before the call", `if (held.kind === 1) held; "a".localeCompare("b");`],
    ["beside structuredClone", "structuredClone(1); if (held.kind === 1) held;"],
    ["in a pattern", `"a".localeCompare("b"); const { kind } = held;`],
    ["through a function", `"a".localeCompare("b"); [held].forEach((one) => one.kind);`],
    ["in one branch", `if (held.kind === 1) { "a".localeCompare("b"); }`],
    ["for its keys with in", `"a".localeCompare("b"); void ("kind" in held);`],
    ["for its keys with hasOwn", `"a".localeCompare("b"); Object.hasOwn(held, "kind");`],
    [
      "of a field that the type doesn't declare",
      `"a".localeCompare("b"); (held as any).other;`,
      false,
    ],
    ["by a setter", `"a".localeCompare("b"); (held as any).kind = 2;`, false],
  ])("take a declared field for a plain property, read %s", (_name, statements, isPlain = true) => {
    const createReader = (returned: string, claim: string) => `
let count = 0;
export const bump = (): void => { count = 7; };
export const put = (held: { n: number; readonly kind: number }): any => {
  count = 5;
  const seen = count;
  ${statements}
  return ${returned};
};
TLA.contract(put, ({ args, exit, pre }) => ${claim});
`;
    const isSame = "pre(() => args[0].n) === args[0].n";
    expect(isProved(createReader("count", "!exit.ok || exit.value === 5"))).toBe(isPlain);
    expect(isProved(createReader("1", isSame))).toBe(isPlain);
    expect(isProved(createReader("seen", "!exit.ok || exit.value === 5"))).toBe(true);
  });

  it.each([
    "if ((held.sizes as any).other === 1) held;",
    "({ ...note });",
    "(held as any).other = 2;",
    "String(note); if (held.kind === 1) held;",
  ])("refuse the state after %s in an action that no step can run", (statement) => {
    const createAction = (returned: string) => `
let count = 0;
export const bump = (): void => { count = 7; };
export const put = (held: { kind: number; sizes: number[] }, note: any): number => {
  count = 5;
  ${statement}
  return ${returned};
};
TLA.contract(put, ({ exit }) => !exit.ok || exit.value === 5);
`;
    expect(isProved(createAction("count"))).toBe(false);
    expect(isProved(createAction("5"))).toBe(true);
  });

  it("keep an argument beside a call that the prover can't follow", () => {
    const createReader = (statements: string) => `
export const put = (held: { n: number; kind: number }): any => { ${statements} return 2; };
TLA.contract(put, ({ args, exit, pre }) => !exit.ok || exit.value === 2 || pre(() => args[0].n) === args[0].n);
`;
    expect(isProved(createReader('"a".localeCompare("b"); return 1;'))).toBe(true);
    const branch = 'if (held.kind === 1) return 1; "a".localeCompare("b");';
    expect(isProved(createReader(branch))).toBe(true);
    const unread = '(held as any).other; "a".localeCompare("b"); return 1;';
    expect(isProved(createReader(unread))).toBe(false);
  });

  it.each(["toString()", "valueOf()", 'hasOwnProperty("absent")'])(
    "refuse a claim about the state after %s of an argument that no step can open",
    (method) => {
      const createState = (returned: string, claim: string) => `
let count = 0;
export const bump = () => { count = 7; };
export const put = (held: { note: object }): any => {
  count = 5;
  held.note.${method};
  return ${returned};
};
TLA.contract(put, ({ exit }) => !exit.ok || exit.value === ${claim});
`;
      expect(isProved(createState("count", "5"))).toBe(false);
      expect(isProved(createState("3", "3"))).toBe(true);
    },
  );

  it("follow a method that a function gives its instances", () => {
    const createOld = (count: number) => `
export const read = (_list: number[]): any => {
  function Old(this: any) { this.size = 1; }
  Old.prototype.grow = function () { return this.size + 1; };
  return new (Old as any)().grow();
};
TLA.contract(read, ({ exit }) => exit.ok && exit.value === ${count});
`;
    expect(isProved(createOld(2))).toBe(true);
    expect(isProved(createOld(1))).toBe(false);
  });

  it.each([
    "const own: any = [1]; own[link].map = value;",
    "const own: any = [1]; Object.assign(own[link], { map: value });",
    "Reflect.get([], link).map = value;",
    "Reflect.construct(Reflect.get(Object, key), [value])();",
    "Reflect.apply(Object.assign, undefined, [Array.prototype, { map: value }]);",
    "Reflect.apply(function (this: any) { this.map = value; }, Array.prototype, []);",
    "(Reflect.getPrototypeOf([]) as any)[key] = value;",
    "(Object.getOwnPropertyDescriptor(Array, key) as any).value.map = value;",
    "(Object.getOwnPropertyDescriptors(Array) as any)[key].value.map = value;",
    "const { constructor: make } = Function.prototype as any; make(value)();",
    "const { prototype } = Array as any; prototype.map = value;",
    "function Old(this: any) { this.map = value; } Reflect.apply(Old, Array.prototype, []);",
  ])("forget a method of a list after %s", (body) => {
    expect(
      isProved(`
export const change = (key: any, link: any, value: any, _list: number[]): void => { ${body} };
export const read = (): any => [1].map((one) => one)[0];
TLA.contract(read, ({ exit }) => exit.ok && exit.value === 1);
`),
    ).toBe(false);
  });
});

describe("laws beside an export that reads a field by an unknown key", () => {
  const ASSUMPTION = "change changes nothing that the laws and the contracts read";

  const createLaw = (body: string, law: string) => `
type Listener = (value: unknown) => void;
const listeners: Record<string, Listener[]> = {};
const subs = new Map<object, Set<() => void>>();
class Kept { read() { return 0; } static zero() { return 0; } }
export const change = (held: any, key: string, value: any): any => { ${body} };
export const holds = TLA.forall((step: 0 | 1) => ${law});
`;

  const listAssumptions = (body: string, law: string) =>
    compileSymbolicProofSpec({
      source: desugar(`import { TLA } from "tla";\n${createLaw(body, law)}`, "spec.ts", "prove"),
      fileName: "/spec.ts",
    }).assumptions?.join("\n");

  it.each([
    "return held[key];",
    "return held[key](value);",
    "return { ...held, [key]: held[key] };",
    "const made: any = {}; for (const name in held) made[name] = held[name]; return made;",
    "const made: any = Array.isArray(held) ? [] : {}; for (const name in held) made[name] = change(held[name], key, value); return made;",
    "for (const name of Object.keys(held)) change(held[name], key, value); return Object.freeze(held);",
    "return Object.fromEntries(Object.keys(held).map((name) => [name, value(held[name], name)]));",
    "(listeners[key] ??= []).push(value); return () => { listeners[key] = listeners[key].filter((one) => one !== value); };",
    "for (const run of listeners[key] ?? []) run(value);",
    'return new Proxy(held, { get(owner, name, self) { const found = Reflect.get(owner, name, self); return typeof found === "function" ? found.bind(owner) : found; } });',
    "return new Proxy(held, { set(owner, name, next, self) { const isDone = Reflect.set(owner, name, next, self); for (const run of subs.get(owner) ?? []) run(); return isDone; } });",
    "for (const name of Object.getOwnPropertyNames(value)) Object.defineProperty(held, name, Object.getOwnPropertyDescriptor(value, name) ?? {}); return held;",
    "return [...held].sort((left, right) => (left[key] < right[key] ? -1 : 1));",
  ])("prove them and say that %s changes nothing", (body) => {
    expect(listAssumptions(body, "Math.max(step, 1) < 2")).toContain(ASSUMPTION);
    expect(listAssumptions(body, "[0, 1].includes(step)")).toContain(ASSUMPTION);
  });

  it.each([
    "held[key] = value;",
    "Reflect.set(held, key, value);",
    "const made: any = held ? [] : {}; for (const name in held) made[name] = held[name];",
    "let owner = held; for (const name of key) owner = owner[name] ??= {}; owner[key] = value;",
    "for (const run of listeners[key] ?? []) run(value);",
    "void [Kept]; held[key] = value;",
    "void [Kept]; held.inner[key] = value;",
  ])("know a method of a class beside %s", (body) => {
    expect(listAssumptions(body, "new Kept().read() === 0 && step < 2")).toContain(ASSUMPTION);
  });

  it.each([
    "(Kept.prototype as any)[key] = value;",
    "const own: any = Kept.prototype; own[key] = value;",
    "const table: any = { Kept }; table.Kept.prototype[key] = value;",
    "const own: any = new Kept(); own.constructor.prototype[key] = value;",
    "for (const owner of [Kept] as any[]) owner[key] = value;",
    "held.read = value;",
  ])("forget the methods of a class beside %s", (body) => {
    const law = "new Kept().read() + Kept.zero() === 0 && step < 2";
    expect(() => listAssumptions(body, law)).toThrow(TlaTypeScriptError);
    expect(listAssumptions("held[key] = value;", law)).toContain(ASSUMPTION);
  });

  it("know a method of a class beside a proxy that calls a function of the caller", () => {
    const source = `import { TLA } from "tla";
class Kept { read() { return 0; } }
export const change = <T extends object>(held: T, log: (line: string) => void): T => new Proxy(held, {
  get(owner, key, self) { log(\`get \${String(key)}\`); return Reflect.get(owner, key, self); },
  deleteProperty(owner, key) { log(\`delete \${String(key)}\`); return Reflect.deleteProperty(owner, key); },
});
export const holds = TLA.forall((step: 0 | 1) => new Kept().read() + step < 2);
`;
    const spec = compileSymbolicProofSpec({
      source: desugar(source, "spec.ts", "prove"),
      fileName: "/spec.ts",
    });
    expect(spec.assumptions?.join("\n")).toContain(ASSUMPTION);
  });

  it.each([
    "held[key].max = value;",
    "(Math as any)[key] = value;",
    "const tools: any = { Math }; tools[key][key] = value;",
    "Object.assign(Math, held[key]);",
    "return held[key], Function(value)();",
  ])("refuse them beside %s", (body) => {
    expect(() => listAssumptions(body, "Math.max(step, 1) < 2")).toThrow(TlaTypeScriptError);
  });

  it.each([
    "held[key][key](value)();",
    "held[key].bind(null, Array.prototype)({ includes: value });",
    "Reflect.get(held, key)[key] = value;",
  ])("refuse a claim on the function that runs %s itself", (body) => {
    const createClaim = (code: string) => `
export const run = (held: any, key: string, value: any): any => { ${code} return [1].includes(1); };
TLA.contract(run, ({ exit }) => !exit.ok || exit.value === true);
`;
    expect(isProved(createClaim(body))).toBe(false);
    expect(isProved(createClaim(""))).toBe(true);
  });

  it("refuse a claim on a method of a class where a skipped call writes an unknown key", () => {
    const createClaim = (code: string) => `
class Kept { read() { return 0; } }
export const run = (key: string, give: () => any): any => {
  try { [key].forEach((name) => { ${code} }); } catch {}
  return new Kept().read();
};
TLA.contract(run, ({ exit }) => !exit.ok || exit.value === 0);
`;
    expect(isProved(createClaim("give()[name] = give;"))).toBe(false);
    expect(isProved(createClaim("void give;"))).toBe(true);
  });

  it.each([
    "own[key][other] = () => false;",
    "(own[key] ??= {})[other] = () => false;",
    "const found = (own[key] ||= {}); found[other] = () => false;",
    "const found = own[key]; found[other] = () => false;",
    "const found = [own[key]][0]; found[other] = () => false;",
    "const { [key]: found } = own; found[other] = () => false;",
    'own[key as "length"][other] = () => false;',
    'const name = key as "length"; own[name][other] = () => false;',
    "const name: any = key; const index: number = name; own[index][other] = () => false;",
    "const held: any = []; (held[key] ??= {}).includes = () => false;",
    '(Reflect.apply(own[key][other], null, ["Array.prototype.includes = () => false"]) as any)();',
    '(Object.getPrototypeOf(async () => 1) as any)[key]("Array.prototype.includes = () => false")();',
  ])("refuse a claim on a function that runs %s", (body) => {
    const createClaim = (code: string) => `
const own: any = [];
export const run = (key: string, other: string): any => { ${code} return [1].includes(1); };
TLA.contract(run, ({ exit }) => !exit.ok || exit.value === true);
`;
    expect(isProved(createClaim(body))).toBe(false);
    expect(isProved(createClaim("void own[key];"))).toBe(true);
    expect(isProved(createClaim("own[key] ??= 1;"))).toBe(true);
  });
});

describe("contracts on a hidden field that skipped code changes", () => {
  it.each([
    ["this.#count = 1 - this.#count;", "box"],
    ["Box.total = 1 - Box.total;", "Box"],
    ["tick.total = 1 - tick.total;", "tick"],
  ])("see the change in %s", (change, changed) => {
    const createHidden = (claim: string) => `
const tick: any = () => 1;
tick.total = 0;
class Box {
  static total = 0;
  #count = 0;
  step() { ${change} return 1; }
  read() { return this.#count; }
}
const box = new Box();
const spare = { count: 1 };
export const put = () => { try { "a".localeCompare("b", box.step() as any); } catch {} };
TLA.contract(put, ({ exit, pre }) => exit.ok && ${claim});
`;
    expect(isProved(createHidden(`TLA.unchanged(() => ${changed})`))).toBe(false);
    expect(isProved(createHidden(`TLA.eq(${changed}, pre(() => ${changed}))`))).toBe(false);
    expect(isProved(createHidden("TLA.unchanged(() => spare)"))).toBe(true);
  });
});

describe("contracts of code that reaches a field that the type doesn't declare", () => {
  const createReached = (body: string, claim: string) => `
let count = 0;
let keep: any = null;
export const bump = (): void => { count = 7; if (keep) keep.n = 7; };
export const put = (held: { n: number; kind?: number }): any => { const own = { n: 5 }; ${body} };
TLA.contract(put, ({ args, exit, pre }: any) => ${claim});
`;
  const isFive = "!exit.ok || exit.value === 5";

  it.each([
    "(held as any).other;",
    "const seen = (held as any).other;",
    "(held as any).other = 1;",
    "Object.assign(held, { other: 1 });",
    "held.toString();",
  ])("let %s run an accessor of the caller", (statement) => {
    expect(isProved(createReached(`count = 5; ${statement} return count;`, isFive))).toBe(false);
    expect(isProved(createReached(`count = 5; ${statement} return 5;`, isFive))).toBe(true);
    expect(isProved(createReached(`${statement} return 5;`, "exit.ok"))).toBe(false);
  });

  it.each([
    "keep = own; (held as any).other;",
    "keep = own; (held as any).other; keep = null; (held as any).other;",
    "const outer = { one: null as any }; keep = outer; outer.one = own; (held as any).other;",
    "const outer: any[] = []; keep = outer; outer.push(own); (held as any).other;",
    "keep = () => { own.n = 7; }; (held as any).other;",
    "(held as any).own = own; (held as any).other;",
    "(held as any).own = () => { own.n = 7; };",
    "(held as any).own = own; own.n = 5; (held as any).other;",
    "held.n = own as any; (held as any).other;",
  ])("forget an object that the accessor may reach: %s", (statement) => {
    expect(isProved(createReached(`${statement} return own.n;`, isFive))).toBe(false);
  });

  it.each([
    "keep = 1; (held as any).other;",
    "keep = own; keep = null; (held as any).other;",
    "keep = 1; JSON.stringify(held);",
    "(held as any).own = { n: own.n }; (held as any).other;",
  ])("keep an object that the accessor can't reach: %s", (statement) => {
    expect(isProved(createReached(`${statement} return own.n;`, isFive))).toBe(true);
  });

  it("give another value at each read", () => {
    const isSame = "!exit.ok || exit.value === true";
    const other = "typeof (held as any).other";
    expect(isProved(createReached(`return ${other} === ${other};`, isSame))).toBe(false);
    expect(
      isProved(createReached(`const seen = ${other}; return seen === ${other};`, isSame)),
    ).toBe(false);
    expect(
      isProved(createReached("const seen = (held as any).other; return seen === seen;", isSame)),
    ).toBe(false);
    expect(isProved(createReached(`const seen = ${other}; return seen === seen;`, isSame))).toBe(
      true,
    );
    expect(
      isProved(createReached("(held as any).other = 1; return (held as any).other === 1;", isSame)),
    ).toBe(false);
  });

  it("take an optional field for a plain property", () => {
    expect(isProved(createReached("count = 5; held.kind; return count;", isFive))).toBe(true);
    expect(isProved(createReached("count = 5; held.kind = 1; return count;", isFive))).toBe(true);
    expect(
      isProved(createReached("held.kind = 1; return held.kind;", "!exit.ok || exit.value === 1")),
    ).toBe(true);
  });
});

describe("contracts of code that converts or tests a value of the caller", () => {
  const createConverted = (body: string, result: string) => `
let count = 1;
export const bump = (): void => { count = 7; };
export const put = (given: any, two: unknown): any => {
  const mine = { n: 1 };
  count = 1;
  try { ${body} } catch {}
  return ${result};
};
TLA.contract(put, ({ exit }) => !exit.ok || exit.value === 1);
`;

  it.each([
    'given + "";',
    '"" + given;',
    "`${given}`;",
    "given * 2;",
    'two + "";',
    "[1].includes(1, given);",
    '"n" in given;',
    "String(given);",
    "[given].join();",
  ])("let %s run the caller's code", (statement) => {
    for (const before of ["", "structuredClone(1); ", "[1].includes(1); "]) {
      expect(isProved(createConverted(before + statement, "Math.max(1, 0)"))).toBe(false);
      expect(isProved(createConverted(before + statement, "count"))).toBe(false);
      expect(isProved(createConverted(before + statement, "mine.n"))).toBe(true);
    }
  });

  it("let instanceof change the program's state", () => {
    for (const before of ["", "structuredClone(1); ", "[1].includes(1); "]) {
      const statement = `${before}given instanceof Object;`;
      expect(isProved(createConverted(statement, "count"))).toBe(false);
      expect(isProved(createConverted(statement, "mine.n"))).toBe(true);
    }
  });

  it("keep what an assumption says about an error", () => {
    expect(
      isProved(`
export const put = (run: () => void): number => {
  try { run(); } catch (error) { if (!(error instanceof RangeError)) return 2; }
  return 1;
};
TLA.contract(put, ({ args, exit }) => {
  TLA.assumes(args[0], (call) => (call.exit.ok || call.exit.error instanceof RangeError) && TLA.modifies(() => []));
  return exit.ok && exit.value === 1;
});
`),
    ).toBe(true);
  });
});

describe("contracts of skipped code that calls a method of an own object", () => {
  const createOwn = (box: string, call: string) => `
export const put = (): any => {
  ${box}
  const act = () => { ${call} };
  structuredClone({ get at() { act(); return 1; } });
  return box.at;
};
TLA.contract(put, ({ exit }) => !exit.ok || exit.value === 0);
`;
  const METHOD = "const box: any = { at: 0, go(_parts: any) { this.at = 5; } };";
  const PROTOTYPE = "const base: any = { get go() { (this as any).at = 5; return 1; } };";

  it.each([
    [METHOD, "box.go`a`;"],
    [METHOD, 'box["go"]`a`;'],
    [METHOD, "(box.go as any)(1);"],
    [METHOD, "(box.go)(1);"],
    [METHOD, "box.go?.(1);"],
    [`${PROTOTYPE} const box: any = { __proto__: base, at: 0 };`, "box.go;"],
    [
      'const box: any = { "__proto__": { get go() { (this as any).at = 5; return 1; } }, at: 0 };',
      "void box.go;",
    ],
  ])("know that it can set a field through this: %s %s", (box, call) => {
    expect(isProved(createOwn(box, call))).toBe(false);
  });

  it.each([
    ["const box: any = { at: 0, go(_parts: any) { return 1; } };", "box.go`a`;"],
    ["const box: any = { __proto__: null, at: 0, go() { return 1; } };", "box.go();"],
  ])("keep a field that it doesn't set: %s %s", (box, call) => {
    expect(isProved(createOwn(box, call))).toBe(true);
  });

  it.each(["list.push`a`;", "(list.push as any)(2);", "list.pop`a`;"])(
    "know that %s changes the list",
    (call) => {
      const box = "const list: any = [1]; const box = { get at() { return list.length - 1; } };";
      expect(isProved(createOwn(box, call))).toBe(false);
    },
  );
});

describe("contracts of code that uses what a call of the host gives", () => {
  const createUsed = (body: string, claim: string) => `
export const put = (): any => { ${body} };
TLA.contract(put, ({ exit }) => ${claim});
`;

  it.each([
    "void (structuredClone(1), run.next());",
    "void (structuredClone(1) && run.next());",
    "void [structuredClone(1), run.next()];",
    "void { one: structuredClone(1), two: run.next() };",
    "void `${structuredClone(1)}${run.next()}`;",
    "void (structuredClone(1), [...run]);",
  ])("run the lazy step in %s", (statement) => {
    const body = `let seen = 0; const run = ([1].values() as any).map(() => { seen = 1; return 1; }); ${statement} return seen;`;
    expect(isProved(createUsed(body, "!exit.ok || exit.value === 0"))).toBe(false);
    expect(isProved(createUsed(body, "!exit.ok || exit.value === 1"))).toBe(true);
  });

  it("know how two words compare only up to the order", () => {
    const body = 'return "a".localeCompare("b");';
    expect(isProved(createUsed(body, "!exit.ok || exit.value === 1 || exit.value === -1"))).toBe(
      true,
    );
    expect(isProved(createUsed(body, "!exit.ok || exit.value === -1"))).toBe(false);
    expect(
      isProved(createUsed('return "a".localeCompare("a");', "!exit.ok || exit.value === 0")),
    ).toBe(true);
  });

  it("keep the target of a WeakRef apart from other objects", () => {
    const body =
      "const box = { n: 1 }; const spare = { n: 1 }; const ref = new WeakRef(box); structuredClone({ get at() { const held = ref.deref(); if (held) held.n = 5; return 1; } });";
    expect(isProved(createUsed(`${body} return box.n;`, "!exit.ok || exit.value === 1"))).toBe(
      false,
    );
    expect(isProved(createUsed(`${body} return spare.n;`, "!exit.ok || exit.value === 1"))).toBe(
      true,
    );
  });
});

describe("contracts that read a built-in after the caller's code", () => {
  const createAfter = (body: string, result: string) => `
const list: number[] = [];
export const put = (given: any, note: { go: number }): any => { ${body} return ${result}; };
TLA.contract(put, ({ exit }) => !exit.ok || exit.value === 1);
`;

  it.each([
    "given.n;",
    'try { "a".localeCompare("b"); (note as any).other; } catch {}',
    "try { given.n; } catch {}",
    "try { given(); } catch {}",
    "try { list.push(1); given(); } catch {}",
    "try { list.push(1); given.n; } catch {}",
    "try { list.push(1); given.go(); } catch {}",
    "try { list.push(1); [...given]; } catch {}",
    "try { list.push(1); given + 1; } catch {}",
    "try { process.getBuiltinModule('diagnostics_channel').channel('d').subscribe(() => {}); given(); } catch {}",
  ])("forget the built-in after %s", (body) => {
    expect(isProved(createAfter(body, "Math.max(1, 0)"))).toBe(false);
    expect(isProved(createAfter(body, "1"))).toBe(true);
  });

  it.each([
    "note.go;",
    'try { "a".localeCompare("b"); note.go; } catch {}',
    "note.go = 2;",
    "const taken = given;",
    "try { list.push(1); } catch {}",
    "try { enum Kind { First } list.push(Kind.First); } catch {}",
    "try { class Item { constructor(readonly size: number) {} } list.push(new Item(1).size); } catch {}",
  ])("keep the built-in after %s", (body) => {
    expect(isProved(createAfter(body, "Math.max(1, 0)"))).toBe(true);
  });
});

describe("contracts of a function that runs the caller's code", () => {
  const STATE_MODULE = `
let total = 1;
let calls = 0;
let held: any = { count: 1 };
let run: any = () => {};
const list: number[] = [];
const fixed = { count: 1 };
export const add = () => { total = 5; held.count = 5; list.push(5); run(); };
`;
  const createCaller = (type: string, body: string, claim: string) => `${STATE_MODULE}
export const put = (given: ${type}): any => { ${body} };
TLA.contract(put, ({ exit }) => !exit.ok || ${claim});
`;
  const RUNS = [
    ["new () => object", "new given();"],
    ["new (one: object) => object", "new given({ count: 1 });"],
    ["new () => object", "Reflect.construct(given, []);"],
    ["new () => object", "class Own extends given {} new Own();"],
    ["{ make: new () => object }", "new given.make();"],
    ["{ new (): object; (): number }", "new given();"],
    ["any", "({ ...given });"],
    ["unknown", "({ ...(given as any) });"],
    ["any", "const copy = { count: 1, ...given };"],
  ];

  it.each(RUNS)("forget the state that the module changes, for %s and %s", (type, code) => {
    for (const [setup, read] of [
      ["const before = total;", "total === before"],
      ["total = 3;", "total === 3"],
      ["const before = held.count;", "held.count === before"],
      ["const before = list.length;", "list.length === before"],
      ["const box = { count: 1 }; held = box;", "box.count === 1"],
      ["let seen = 1; run = () => { seen = 5; };", "seen === 1"],
    ]) {
      expect(isProved(createCaller(type, `${setup} ${code} return ${read};`, "exit.value"))).toBe(
        false,
      );
    }
  });

  it.each(RUNS)("keep what no caller can change, for %s and %s", (type, code) => {
    for (const [setup, read] of [
      ["", "1 + 0"],
      ["const own = { count: 1 };", "own.count"],
      ["calls++; const own = 1;", "own"],
      ["", "fixed.count"],
    ]) {
      expect(
        isProved(createCaller(type, `${setup} ${code} return ${read};`, "exit.value === 1")),
      ).toBe(true);
    }
  });

  it("forget an object that they hand to a constructor", () => {
    const body = "const box = { count: 1 }; new given(box); return box.count;";
    expect(isProved(createCaller("new (one: object) => object", body, "exit.value === 1"))).toBe(
      false,
    );
  });

  it.each(RUNS)("forget the built-ins that the caller may replace, for %s and %s", (type, code) => {
    for (const setup of ["", "const before = total;", "held.count = 3;"]) {
      const body = `${setup} ${code} return Math.max(1, 0);`;
      expect(isProved(createCaller(type, body, "exit.value === 1"))).toBe(false);
    }
  });

  it.each(["", "const before = total;"])("keep what a spread can't change after %s", (setup) => {
    for (const body of [
      "const copy = { ...given, count: 1 }; return copy.count;",
      "const most = Math.max(1, 0); ({ ...given }); return most;",
    ]) {
      expect(isProved(createCaller("any", `${setup} ${body}`, "exit.value === 1"))).toBe(true);
    }
  });

  it.each([
    "const first: any = {}; new given(first); first.x = STORED;",
    "const first: any = {}; new given({ first }); first.x = { inner: STORED };",
    "held = STORED;",
    "note.box = STORED;",
    "const mid = { inner: STORED }; note.box = mid;",
    "Object.assign(note, { box: STORED });",
  ])("forget an object that they reach through %s", (store) => {
    const createStored = (stored: string, code: string) => `${STATE_MODULE}
export const put = (note: { box: object }, given: any): any => {
  const box: any = { count: 1 };
  const spare: any = {};
  ${store.replace("STORED", stored)} ${code}
  return box.count;
};
TLA.contract(put, ({ exit }) => !exit.ok || exit.value === 1);
`;
    for (const code of ["({ ...given });", "new given();", "given();", '"n" in given;']) {
      expect(isProved(createStored("box", code)), code).toBe(false);
      expect(isProved(createStored("spare", code)), code).toBe(true);
    }
  });

  it("don't expect a constructor to throw or to return", () => {
    const body = "try { new given(); return 1; } catch { return 2; }";
    expect(isProved(createCaller("new () => object", body, "exit.value === 1"))).toBe(false);
    expect(isProved(createCaller("new () => object", body, "exit.value === 2"))).toBe(false);
    expect(isProved(createCaller("new () => object", body, "exit.value <= 2"))).toBe(true);
  });

  it("know what a constructor returns by its type", () => {
    const made = "new () => { count: 1 | 2 }";
    expect(isProved(createCaller(made, "return new given().count;", "exit.value <= 2"))).toBe(true);
    expect(isProved(createCaller(made, "return new given().count;", "exit.value === 2"))).toBe(
      false,
    );
    const read = "return typeof given;";
    expect(isProved(createCaller(made, read, 'exit.value === "function"'))).toBe(true);
    expect(isProved(createCaller(made, read, 'exit.value === "object"'))).toBe(false);
  });
});

describe("contracts beside a class that extends what a caller passes", () => {
  const createClass = (type: string, parent: string, claim: string) => `
export const put = (given: ${type}): any => {
  const plain: any = () => 1;
  try { class Own extends (${parent} as any) {} return 6; } catch { return 5; }
};
TLA.contract(put, ({ exit }) => exit.ok && exit.value === ${claim});
`;

  it.each(["new () => object", "() => void", "{ size: number }", "any", "unknown"])(
    "don't say that a value of the type %s can't be extended",
    (type) => {
      expect(isProved(createClass(type, "given", "5"))).toBe(false);
    },
  );

  it.each(["number[]", "readonly number[]", "[number, number]", "number[] | string"])(
    "know that a value of the type %s can't be extended",
    (type) => {
      expect(isProved(createClass(type, "given", "5"))).toBe(true);
      expect(isProved(createClass(type, "given", "6"))).toBe(false);
    },
  );

  it("don't take a class for a list because its type allows both", () => {
    const type = "number[] | (new () => object)";
    expect(isProved(createClass(type, "given", "5"))).toBe(false);
    expect(isProved(createClass(type, "given", "6"))).toBe(false);
  });

  it("know that a bound constructor fits its type and can't be extended", () => {
    const given = class {}.bind(null);
    expect(() => class extends given {}).toThrow(TypeError);
    for (const member of ["", "static one = 1;", "one = 1;", "one() {}"]) {
      const extend = (claim: string) =>
        createClass("new () => object", "given", claim).replace(
          "{} return 6",
          `{ ${member} } return 6`,
        );
      expect(isProved(extend("5"))).toBe(false);
      expect(isProved(extend("6"))).toBe(false);
      expect(isProved(extend("6 || exit.value === 5"))).toBe(true);
    }
  });

  it("know that a bound class fits a type with a prototype and can't be extended", () => {
    class Base {}
    const extend = (Parent: typeof Base) => {
      try {
        return typeof class extends Parent {};
      } catch {
        // HACK: a class that can't be extended is the only thing that throws here
        return "thrown";
      }
    };
    expect([extend(Base), extend(Base.bind(null))]).toEqual(["function", "thrown"]);
    const extendBase = (claim: string) => `
class Base {}
export const extend = (Parent: typeof Base): string => {
  try { class Own extends Parent {} return typeof Own; } catch { return "thrown"; }
};
TLA.contract(extend, ({ exit }) => exit.ok && (exit.value === ${claim}));
`;
    expect(isProved(extendBase('"function"'))).toBe(false);
    expect(isProved(extendBase('"thrown"'))).toBe(false);
    expect(isProved(extendBase('"function" || exit.value === "thrown"'))).toBe(true);
  });

  it("read the prototype of a constructor each time", () => {
    const extendTwice = (claim: string) => `
export const put = (given: new () => object): any => {
  let one = 0;
  let two = 0;
  try { class Own extends given {} one = 1; } catch {}
  try { class Own extends given {} two = 1; } catch {}
  return one === two;
};
TLA.contract(put, ({ exit }) => exit.ok && exit.value === ${claim});
`;
    expect(isProved(extendTwice("true"))).toBe(false);
    expect(isProved(extendTwice("false"))).toBe(false);
    expect(isProved(extendTwice("true || exit.value === false"))).toBe(true);
  });

  it("know which values can be extended", () => {
    expect(isProved(createClass("number", "undefined", "5"))).toBe(true);
    expect(isProved(createClass("number", "plain", "5"))).toBe(true);
  });
});

describe("contracts on bytes that several views share", () => {
  const createBytes = (skipped: string, read: string, claim: string) => `
export const put = (size: number): any => {
  const buffer = new ArrayBuffer(8);
  const one: any = new DataView(buffer);
  const two: any = new DataView(buffer);
  const bytes: any = new Uint8Array(buffer);
  const other: any = new DataView(new ArrayBuffer(8));
  try { ${skipped} } catch {}
  return ${read};
};
TLA.contract(put, ({ exit }) => !exit.ok || exit.value === ${claim});
`;
  const createUsing = (write: string) =>
    `using gone = { [Symbol.dispose]() { size.toString(3); ${write}; } } as any;`;
  const READS = [
    "one.getInt8(0)",
    "two.getInt8(0)",
    "bytes[0]",
    "new Uint8Array(buffer)[0]",
    "new DataView(buffer).getInt8(0)",
    "new Uint8Array(buffer.slice(0, 1))[0]",
  ];

  it.each([
    "one.setInt8(0, 6)",
    "bytes[0] = 6",
    "bytes.fill(6)",
    "new Uint8Array(buffer)[0] = 6",
    "new DataView(one.buffer).setInt8(0, 6)",
  ])("see the write %s in code that they skip", (write) => {
    for (const read of READS) {
      expect(isProved(createBytes(createUsing(write), read, "0"))).toBe(false);
    }
  });

  it.each([
    "view.getUint8(note(1, 2), note(2, 0))",
    "view.getUint8(note(1, -1), note(2, 0))",
    "view.getUint16(note(1, 0), note(2, 0), note(3, 0))",
    "view.getUint8(0n)",
    "view.getUint16(0, NaN)",
    "view.setUint8(note(1, -1), note(2, 5))",
    "view.setUint8(note(1, 100), note(2, 5))",
    "view.setUint16(note(1, 0), note(2, 5), note(3, 0), note(4, 0))",
    "view.setUint8(0, note(1, undefined))",
    "view.setUint8(0, { valueOf() { view.setUint8(0, 8); view.setUint8(1, 9); return 7; } })",
    "view.setUint8.call({}, note(1, 0), note(2, 5))",
    "view.setBigInt64(0, note(1, 5))",
    "new DataView(buffer, note(1, -1), note(2, 1)).byteLength",
    "new DataView(buffer, note(1, 9), note(2, 1)).byteLength",
    "new DataView(buffer, note(1, 2), note(2, undefined)).byteLength",
    "new DataView({}, note(1, 0)).byteLength",
    "new Uint16Array(buffer, note(1, 1), note(2, 1)).length",
    "new Uint8Array(buffer, note(1, 1), note(2, 1)).length",
    "new Uint8Array(buffer, 0n).length",
    "new SharedArrayBuffer(note(1, -1)).byteLength",
    "new ArrayBuffer(2n).byteLength",
    "buffer.slice(note(1, 1), note(2, undefined)).byteLength",
    "buffer.slice(1n).byteLength",
  ])("convert the arguments of %s in the order of the host", (call) => {
    const body = `
  const buffer = new ArrayBuffer(8);
  const view = new DataView(buffer);
  let order = "";
  const note = (place, value) => ({
    valueOf() { order += place; view.setUint8(3, view.getUint8(3) + 1); return value; },
  });
  let result = "";
  try { result += ${call}; } catch (error) { result = error instanceof RangeError ? "range" : "type"; }
  return order + " " + result + " " + view.getUint8(0) + view.getUint8(1) + view.getUint8(3);`;
    const expected: unknown = new Function(body)();
    const claim = (operator: string) => `
export const put = (size: number): any => {${body}
};
TLA.contract(put, ({ exit }) => exit.ok && exit.value ${operator} ${JSON.stringify(expected)});
`;
    expect(isProved(claim("==="))).toBe(true);
    expect(isProved(claim("!=="))).toBe(false);
  });

  const DECODE = "new TextDecoder().decode(new Uint8Array([65, 255]), OPTIONS)";
  const DECODER = 'new TextDecoder("utf-8", OPTIONS)';
  const FORMAT = 'new Intl.NumberFormat("en", OPTIONS).format(0.5)';
  const PATH = "path.format(OPTIONS)";
  it.each([
    [DECODE, "{ get stream() { return note(1, false); } }"],
    [DECODE, "{ get stream() { return note(1, order.length > 1); } }"],
    [DECODE, "{ get other() { return note(1, 0); }, get stream() { return note(2, 0); } }"],
    [DECODE, '{ get other() { throw new Error("no"); } }'],
    [DECODE.replace("OPTIONS", "{}, OPTIONS"), "{ get stream() { return note(1, false); } }"],
    [DECODE.replace("()", '("latin1")'), "{ get stream() { return note(1, false); } }"],
    [DECODER, "{ get fatal() { return note(1, 0); }, get ignoreBOM() { return note(2, 0); } }"],
    [DECODER.replace("utf-8", "none"), "{ get fatal() { return note(1, 0); } }"],
    [
      DECODER,
      "{ get fatal() { throw note(1, new Error()); }, get other() { return note(2, 0); } }",
    ],
    [FORMAT, '{ get style() { this.maximumFractionDigits = 0; return note(1, "percent"); } }'],
    [FORMAT, "{ get style() { note(1, 0); }, get maximumFractionDigits() { return note(2, 0); } }"],
    [FORMAT, '{ get localeMatcher() { this.style = "percent"; }, style: "decimal" }'],
    [FORMAT, '{ get localeMatcher() { this.style = "percent"; } }'],
    [
      "Buffer.from(OPTIONS)",
      "{ get length() { return note(1, 1); }, get other() { note(2, 0); }, 0: 7 }",
    ],
    [PATH, '{ dir: "d", base: "b" }'],
    [PATH, '{ get base() { return note(1, "b"); }, get dir() { return note(2, "d"); } }'],
    [PATH, 'new (class { dir = "d"; get base() { return "b"; } })()'],
    [PATH, 'path.parse("/a/b.c")'],
    [PATH, "[]"],
  ])("read the options of %s as the host does: %s", (call, options) => {
    const body = `
  let order = "";
  const note = (place, value) => { order += place; return value; };
  let result = "";
  try { result += ${call.replace("OPTIONS", options)}; } catch { result = "threw"; }
  return order + " " + result;`;
    const expected: unknown = new Function("path", body)(path);
    const claim = (operator: string) => `import path from "node:path";
export const put = (size: number): any => {${body}
};
TLA.contract(put, ({ exit }) => exit.ok && exit.value ${operator} ${JSON.stringify(expected)});
`;
    expect(isProved(claim("==="))).toBe(true);
    expect(isProved(claim("!=="))).toBe(false);
  });

  it.each(['new TextEncoder().encodeInto("a", bytes)', 'Buffer.from("a").copy(bytes)'])(
    "see that %s writes into a list of the module",
    (call) => {
      const claim = (text: string) => `
const bytes = new Uint8Array(4);
export const put = (size: number): number => { ${call}; return bytes[0]; };
TLA.contract(put, ({ exit, pre }) => ${text});
`;
      expect(isProved(claim("pre(() => bytes[0]) === 97"))).toBe(false);
      expect(isProved(claim("TLA.unchanged(() => bytes)"))).toBe(false);
      expect(isProved(claim("exit.ok && exit.value === 97"))).toBe(true);
    },
  );

  it("see a write beside syntax that the prover doesn't know", () => {
    const skipped = "class Odd { accessor size = (bytes[0] = 6); } new Odd();";
    for (const read of READS) expect(isProved(createBytes(skipped, read, "0"))).toBe(false);
  });

  it("don't forget the input that a TextDecoder keeps", () => {
    const body = `
const decoder = new TextDecoder();
export const put = (size: number): any => {
  try { decoder.decode(new Uint8Array([0xe2, 0x82]), { stream: true }); } catch {}
  return decoder.decode(new Uint8Array([65]));
};
TLA.contract(put, ({ exit }) => !exit.ok || exit.value === "A");
`;
    expect(isProved(body)).toBe(false);
    expect(isProved(body.replace("stream: true", "stream: false"))).toBe(true);
  });

  it("keep the bytes of a buffer that the code doesn't change", () => {
    const skipped = createUsing("new DataView(one.buffer).setInt8(0, 6)");
    expect(isProved(createBytes(skipped, "other.getInt8(0)", "0"))).toBe(true);
  });
});

describe("contracts that call a built-in which the caller may have replaced", () => {
  const CODES = [
    "({ ...given });",
    "new given();",
    '"n" in given;',
    "for (const one in given) {}",
    "given.n = 1;",
    "class Own extends given {} new Own();",
  ];
  const createLater = (code: string, body: string, claim: string) => `
export const put = (given: any, size: number): any => { ${code} ${body} };
TLA.contract(put, ({ args, exit }) => ${claim});
`;
  const isOneOrTwo = "!exit.ok || exit.value === 1 || exit.value === 2";
  const isOne = "!exit.ok || exit.value === 1";

  it.each([
    ["return Math.max(size, 1) > 1 ? 2 : 1;", isOneOrTwo],
    ["if (Math.max(size, 1) > 1) return 2; return 1;", isOneOrTwo],
    ["let got = 1; if (Math.max(size, 1) > 1) got = 2; return got;", isOneOrTwo],
    ["const get = () => (Math.max(size, 1) > 1 ? 2 : 1); return get();", isOneOrTwo],
    ["switch (Math.max(size, 1)) { case 1: return 1; default: return 2; }", isOneOrTwo],
    ["return Object.keys({ a: 1 }).length > 5 ? 2 : 1;", isOneOrTwo],
    ["return new Map([[1, 1]]).size > 5 ? 2 : 1;", isOneOrTwo],
    ["return Math.max(size, 1) > 1;", "!exit.ok || exit.value === true || exit.value === false"],
    ["return !Math.max(size, 1);", "!exit.ok || exit.value === true || exit.value === false"],
    ["const own = { a: 1, b: Math.max(size, 1) }; return own.a;", isOne],
    ["return [1, Math.max(size, 1)].length;", "!exit.ok || exit.value === 2"],
    ['if (size > 3) throw new Error("large"); return 1;', "args[1] <= 3 || !exit.ok"],
  ])("keep what holds for any result: %s", (body, claim) => {
    for (const code of CODES) expect(isProved(createLater(code, body, claim))).toBe(true);
  });

  it.each([
    ["const own = [1];", "own.map((one) => one)[0]"],
    ["const own: number[] = [];", "own.push(1)"],
    ["const own = [1].values();", "own.next().value"],
    ["const own = new Uint8Array([1]);", "own.at(0)"],
    ["const own: any = {};", "((own.a = 1), own.a)"],
    ["const own = new Date(1);", "own.getTime()"],
    ["const own = () => 1;", "own.call(undefined)"],
  ])("forget a method of a prototype: %s %s", (setup, read) => {
    for (const code of CODES) {
      expect(isProved(createLater(`${setup} ${code}`, `return ${read};`, isOne)), code).toBe(false);
    }
    expect(isProved(createLater(setup, `return ${read};`, isOne))).toBe(true);
  });

  it.each([
    "const bump = () => { got = 2; }; CODE Array.isArray(bump);",
    "const bump = () => { got = 2; }; CODE Array.isArray(bump); Math.max(1, 0);",
    "CODE [1].forEach(() => { got = 2; });",
    "CODE [1].forEach(() => { got = 2 as any; });",
  ])("know the values that a function gives a variable: %s", (body) => {
    const createGot = (code: string, claim: string) =>
      createLater(`let got: any = 1; ${body.replace("CODE", code)}`, "return got;", claim);
    for (const code of CODES) {
      expect(isProved(createGot(code, isOneOrTwo)), code).toBe(true);
      expect(isProved(createGot(code, isOne)), code).toBe(false);
      expect(isProved(createGot(code, "!exit.ok || exit.value === 2")), code).toBe(false);
    }
  });

  it.each([
    ["got = null;", "null"],
    ["got = undefined;", "undefined"],
    ["got = -2;", "-2"],
    ["got = 2n;", "2n"],
    ['got = "b";', '"b"'],
    ["got = true;", "true"],
    ["got = false;", "false"],
    ["got &&= 2;", "2"],
    ["got = size > 2 ? 2 : 2;", "2"],
    ["(got as any) = 2;", "2"],
    ["got! = 2;", "2"],
  ])("know the constant that a function gives a variable: %s", (change, given) => {
    const body = `CODE [1].forEach(() => { ${change} }); return got;`;
    for (const code of CODES) {
      const isGiven = (claim: string) =>
        isProved(createLater("let got: any = 1;", body.replace("CODE", code), claim));
      expect(isGiven(`!exit.ok || exit.value === 1 || exit.value === ${given}`), code).toBe(true);
      expect(isGiven(isOne), code).toBe(false);
      expect(isGiven(`!exit.ok || exit.value === ${given}`), code).toBe(false);
    }
  });

  it.each([
    ["let got: any;", "got = 2;", "undefined"],
    ["let got: any = null;", "got ??= 2;", "null"],
    ["let got: any = 0;", "got ||= 2;", "0"],
  ])("know the constant that a variable starts with: %s %s", (setup, change, start) => {
    const body = `CODE [1].forEach(() => { ${change} }); return got;`;
    for (const code of CODES) {
      const isGiven = (claim: string) =>
        isProved(createLater(setup, body.replace("CODE", code), claim));
      expect(isGiven(`!exit.ok || exit.value === 2 || exit.value === ${start}`), code).toBe(true);
      expect(isGiven(`!exit.ok || exit.value === ${start}`), code).toBe(false);
      expect(isGiven("!exit.ok || exit.value === 2"), code).toBe(false);
    }
  });

  it.each([
    ["got++;", ">= 1", "1 \\+ COUNT >= 1"],
    ["++got;", ">= 1", "1 \\+ COUNT >= 1"],
    ["got += 2;", ">= 1", "1 \\+ COUNT >= 1"],
    ["got = got + 1;", ">= 1", "1 \\+ COUNT >= 1"],
    ["got -= -1;", ">= 1", "1 \\+ COUNT >= 1"],
    ["got--;", "<= 1", "1 - COUNT <= 1"],
    ["got -= 3;", "<= 1", "1 - COUNT <= 1"],
    ["got = got - 1;", "<= 1", "1 - COUNT <= 1"],
    ["got += -1;", "<= 1", "1 - COUNT <= 1"],
    ["got += size > 2 ? 2 : -2;", ">= 1", "COUNT - COUNT >= 1"],
  ])("know that a function only counts a variable up or down: %s", (change, claim, formula) => {
    const expected = new RegExp(formula.replaceAll("COUNT", "a_count_of_skipped_code_\\d+"));
    for (const body of [
      `CODE [1].forEach(() => { ${change} }); return got;`,
      `CODE for (const one of [1]) { ${change} } return got;`,
    ]) {
      for (const code of CODES) {
        const createCounted = (claimed: string) =>
          createLater("let got = 1;", body.replace("CODE", code), claimed);
        const source = compileProof(createCounted(`!exit.ok || exit.value ${claim}`));
        expect(source, code).toMatch(expected);
        expect(source, code).toMatch(/a_count_of_skipped_code_\d+ \\in Nat/);
        expect(isProved(createCounted(isOne)), code).toBe(false);
      }
    }
  });

  it.each(["got += size;", "got += 1;", "got = `${got}b`;", 'got = got + "b";'])(
    "know that a function only makes a text longer: %s",
    (change) => {
      const body = `CODE [1].forEach(() => { ${change} }); return got;`;
      for (const code of CODES) {
        const isText = (claim: string) =>
          isProved(createLater('let got: any = "a";', body.replace("CODE", code), claim));
        expect(isText('!exit.ok || typeof exit.value === "string"'), code).toBe(true);
        expect(isText('!exit.ok || exit.value === "a"'), code).toBe(false);
      }
    },
  );

  it.each([
    ["1", 'got += "b";', 'typeof exit.value === "number"'],
    ["1", "got *= 2;", "exit.value === 1"],
    ["1", "got = `b`; got++;", 'typeof exit.value === "string"'],
    ["null", "got++;", "exit.value === null"],
    ['"a"', "got++;", 'typeof exit.value === "string"'],
    ['"a"', "got -= 1;", 'typeof exit.value === "string"'],
    ['"a"', "got += 1; got--;", 'typeof exit.value === "string"'],
    ['"a"', "got = 1; got += size;", 'typeof exit.value === "string"'],
  ])(
    "know the types of a variable that starts as %s and may hold another value: %s",
    (start, change, wrong) => {
      const body = `CODE [1].forEach(() => { ${change} }); return got;`;
      for (const code of CODES) {
        const isGiven = (claim: string) =>
          isProved(createLater(`let got: any = ${start};`, body.replace("CODE", code), claim));
        expect(isGiven('!exit.ok || typeof exit.value !== "symbol"'), code).toBe(true);
        expect(isGiven(`!exit.ok || ${wrong}`), code).toBe(false);
      }
    },
  );

  it.each([
    ["let got = size;", "got++;", ">= args[1]", "size \\+ 0 \\+ COUNT >= size"],
    ["let got = 1; got = 5;", "got++;", ">= 5", "5 \\+ COUNT >= 5"],
    ["const step = 2; let got = 1;", "got += step;", ">= 1", "1 \\+ COUNT >= 1"],
    ["const step = -2; let got = 1;", "got += step;", "<= 1", "1 - COUNT <= 1"],
    ["let got = 1; { let got = size; got; }", "got++;", ">= 1", "1 \\+ COUNT >= 1"],
  ])("count from the value that a variable had: %s %s", (start, change, claim, formula) => {
    const expected = new RegExp(formula.replaceAll("COUNT", "a_count_of_skipped_code_\\d+"));
    for (const code of CODES) {
      const body = `${start} ${code} [1].forEach(() => { ${change} }); return got;`;
      expect(compileProof(createLater("", body, `!exit.ok || exit.value ${claim}`)), code).toMatch(
        expected,
      );
    }
  });

  it.each([
    'Math.max((got = 2), String(size).localeCompare("b"));',
    '(got = 2), String(size).localeCompare("b");',
    "try { new given((got = 2)); } catch {}",
  ])("know a variable that the skipped statement itself assigns: %s", (statement) => {
    for (const code of CODES) {
      const isGiven = (claim: string) =>
        isProved(createLater("let got: any = 1;", `${code} ${statement} return got;`, claim));
      expect(isGiven(isOneOrTwo), code).toBe(true);
      expect(isGiven(isOne), code).toBe(false);
    }
  });

  it.each([
    "const step = 2; let got = 1; CODE [-2].forEach((step) => { got += step; }); return got;",
    "const step = 2; let got: any = 1; CODE [1].forEach(function step() { got += step as any; }); return got;",
    "let got: any = 1; { const step = 2; step; } CODE [1].forEach(() => { got += step; }); return got;",
    "const own = { a: 1 }; let got: any = own; CODE [1].forEach(() => { got++; }); return got;",
  ])("don't guess the step or the start of a count: %s", (body) => {
    const isKnown = '!exit.ok || typeof exit.value !== "symbol"';
    for (const code of CODES) {
      expect(isProved(createLater("", body.replace("CODE", code), isKnown)), code).toBe(false);
    }
  });

  it("know a variable whose name tla-ts's own code uses too", () => {
    const body = "CODE [1].forEach(() => { text = 2; }); return text;";
    for (const code of CODES) {
      const isGiven = (claim: string) =>
        isProved(createLater("let text: any = 1;", body.replace("CODE", code), claim));
      expect(isGiven(isOneOrTwo), code).toBe(true);
      expect(isGiven(isOne), code).toBe(false);
    }
  });

  it("don't take a variable of a loop or a negative zero for a constant", () => {
    const loop =
      "const bump = () => { got = 2; }; for (var got of [size + 3] as any) {} CODE Array.isArray(bump); return got;";
    const zero = "CODE [1].forEach(() => { got = -0; }); return got;";
    for (const code of CODES) {
      const isKnown = `${isOneOrTwo} || exit.value === undefined`;
      expect(
        isProved(createLater("var got: any = 1;", loop.replace("CODE", code), isKnown)),
        code,
      ).toBe(false);
      expect(
        isProved(
          createLater(
            "let got: any = 1;",
            zero.replace("CODE", code),
            "!exit.ok || 1 / exit.value > 0",
          ),
        ),
        code,
      ).toBe(false);
    }
  });

  it.each([
    "let got: any = 1; CODE [1].forEach(() => { got++; }); return got;",
    "let got: any = 1; CODE [1].forEach(() => { got += 1; }); return got;",
    "let got: any = 1; CODE [1].forEach(() => { [got = 2] = [3]; }); return got;",
    "let got: any = 1; CODE [1].forEach(() => { [[got = 2] = [3]] = [] as any; }); return got;",
    "let got: any = 1; CODE [1].forEach(() => { for ([got = 2] of [[3]]) {} }); return got;",
    "let got: any = 1; CODE [1].forEach(() => { ({ one: [got = 2] } = { one: [3] }); }); return got;",
    "let got: any = 1; CODE [1].forEach(() => { ({ one: got = 2 } = { one: 3 }); }); return got;",
    "let got: any = 1; CODE [1].forEach(() => { ({ got = 2 } = { got: 3 }); }); return got;",
    "let got: any = 1; CODE [1].forEach(() => { [got] = [3]; }); return got;",
    "let got: any = 1; CODE [1].forEach(() => { for (got of [3]) {} }); return got;",
    "let got: any = 1; CODE [1].forEach(() => { got = size; }); return got;",
    "let got: any = 1; CODE [1].forEach(() => { got = size > 2 ? 2 : 3; }); return got;",
    'let got: any = 1; CODE [1].forEach(() => { eval("got = 3"); }); return got;',
  ])("don't guess another value that a function gives a variable: %s", (body) => {
    for (const code of CODES) {
      const later = body.replace("CODE", code);
      expect(isProved(createLater("", later, isOneOrTwo)), code).toBe(false);
      expect(isProved(createLater("", later, "!exit.ok || exit.value !== 3")), code).toBe(false);
    }
  });

  it.each([
    ["return Math.max(1, 0);", isOne],
    ["return Math.max(1, 0) > 1 ? 2 : 1;", isOne],
    ["if (Math.max(1, 0) > 1) return 2; return 1;", isOne],
    ["return !Math.max(1, 0);", "!exit.ok || exit.value === false"],
    ["return Math.max(1, 0) > 1 ? 1 : 1;", "exit.ok"],
    ["new Map(); return 1;", "exit.ok"],
    ["const own: any = { a: 1 }; Math.max(own); return own.a;", isOne],
    ["const own: any = { a: 1 }; if (Math.max(own)) {} return own.a;", isOne],
    ["const own: any = { a: 1 }; new Map([[1, own]]); return own.a;", isOne],
    ["let seen = 1; if ([1].some(() => (seen = 2))) {} return seen;", isOne],
    ["let at = 1; Math.max((at = 2)); return at;", isOne],
    ["let at = 1; if ((at = 2) && Math.max(1, 0)) {} return at;", isOne],
    ["let at = 1; try { Math.max(1, 0); } catch { at = 2; } return at;", isOne],
    ["let got = 1; try { got = Math.max(1, 0) ? 2 : 3; } catch {} return got;", "exit.value !== 1"],
  ])("forget what depends on the result: %s", (body, claim) => {
    for (const code of CODES) expect(isProved(createLater(code, body, claim))).toBe(false);
  });
});

describe("laws next to an export that loads a module later", () => {
  const isLawProved = (load: string, files: Record<string, string> = {}) => {
    const source = `import { TLA } from "tla";
export const load = async () => { ${load} };
export const isSmall = TLA.forall((step: 0 | 1) => Math.max(step, 0) < 2);
`;
    try {
      return compileSymbolicProofSpec({
        source: desugar(source, "/main.ts", "prove"),
        fileName: "/main.ts",
        files: new Map(Object.entries(files)),
      }).source.includes("\nisSmall ==\n  TRUE\n");
    } catch (error) {
      if (error instanceof TlaTypeScriptError) return false;
      throw error;
    }
  };
  const SHOW_PAGE = 'const page = await import("./page"); return page.show();';

  it.each([
    'await import("node:fs");',
    'return (await import("node:path")).join("a", "b");',
    'const { readFile } = await import("node:fs/promises"); return readFile("a", "utf8");',
  ])("hold when it runs %s", (load) => {
    expect(isLawProved(load)).toBe(true);
  });

  it.each([
    'const vm = await import("node:vm"); vm.runInThisContext("Math.max = () => 5");',
    'const { createRequire } = await import("node:module"); createRequire("/")("./page");',
    'await import("node:fs"); Math.max = () => 5;',
  ])("may break when it runs %s", (load) => {
    expect(isLawProved(load)).toBe(false);
  });

  it.each([
    ["export const show = () => 1;", ""],
    ["let count = 0; export const show = () => { count += 1; return count; };", ""],
    [
      'import { all } from "./deep"; export const show = () => all;',
      "export const all = [1, 2].map((one) => one * 2);",
    ],
  ])("hold when the loaded file is %s", (page, deep) => {
    expect(isLawProved(SHOW_PAGE, { "/page.ts": page, "/deep.ts": deep })).toBe(true);
  });

  const BREAKING = "Math.max = () => 5;";

  it.each([
    [`${BREAKING} export const show = () => 1;`, ""],
    [`export const show = () => { ${BREAKING} return 1; };`, ""],
    [`class One { static { ${BREAKING} } } export const show = () => One;`, ""],
    ["const held = Math; held.max = () => 5; export const show = () => 1;", ""],
    ["Object.assign(Math, { max: () => 5 }); export const show = () => 1;", ""],
    ['import "./deep"; export const show = () => 1;', `${BREAKING} export {};`],
    ['export { show } from "./deep";', `${BREAKING} export const show = () => 1;`],
    ['export const show = async () => import("./deep");', `${BREAKING} export {};`],
  ])("may break when the loaded file is %s", (page, deep) => {
    expect(isLawProved(SHOW_PAGE, { "/page.ts": page, "/deep.ts": deep })).toBe(false);
  });
});
