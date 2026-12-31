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
    ["a using declaration", "using own = { [Symbol.dispose]: () => { held.count = 6; } };"],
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
    expect(isProved(createBody(`{ String(size); ${code} }`))).toBe(false);
    expect(
      isProved(createBody(`const make = () => { ${code} }; [String(size)].forEach(make);`)),
    ).toBe(false);
    expect(isProved(createBody("{ String(size); class Own { go() {} } }"))).toBe(true);
  });
});

describe("contracts beside a refused statement that they skip as a whole", () => {
  const STATEMENTS = [
    ["a using declaration", "using own = tool;"],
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
    expect(isProved(createBody(code, "exit.value[0] === args[0]"))).toBe(false);
    const alone = createBody(code, "exit.value === args[0]");
    expect(isProved(alone.replace("[size, held.count, text]", "size"))).toBe(true);
  });

  it.each(STATEMENTS)("forget what a function may change beside %s", (_name, code) => {
    for (const read of ["held.count", "text"]) {
      const body = createBody(code, "exit.value === 0").replace("[size, held.count, text]", read);
      expect(isProved(body)).toBe(false);
    }
  });

  it("know that a using declaration acts when its block ends", () => {
    const body = createBody("using own = tool; text = 0;", "exit.value === 0");
    expect(isProved(body.replace("[size, held.count, text]", "text"))).toBe(false);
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
    ["a new list in a field", "held.items = [...held.items, 1];", "held.items.length < 300"],
  ])("prove where they don't read it: %s", (_name, part, claim) => {
    expect(isProved(createGrowing(part, "held.count === 5"))).toBe(true);
    expect(isProved(createGrowing(part, claim))).toBe(false);
  });

  it("read what its length decides", () => {
    const part = "list.push(1); if (list.length === 300) held.count = 6;";
    expect(isProved(createGrowing(part, "held.count === 5"))).toBe(false);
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
  const createHeld = (state: string, change: string, isLoud: boolean) => `${state}
export const put = (held: { n: number }) => {
  ${isLoud ? '"a".localeCompare("b");' : ""}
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
    expect(isProved(createHeld(state, change, false))).toBe(false);
    expect(isProved(createHeld(state, change, true))).toBe(false);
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
    expect(isProved(createHeld(state, change, false))).toBe(true);
    expect(isProved(createHeld(state, change, true))).toBe(true);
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
  const createUsing = (target: string) => `${STATE}
const make = () => ({ [Symbol.dispose]: () => { ${target}.count = 6; } });
export const put = (size: number): any => {
  { using made = make(); }
  return held.count;
};
TLA.contract(put, ({ exit }: any) => !exit.ok || exit.value === 5);
`;

  it("follow what its value disposes of", () => {
    expect(isProved(createUsing("spare"))).toBe(true);
    expect(isProved(createUsing("held"))).toBe(false);
  });
});
