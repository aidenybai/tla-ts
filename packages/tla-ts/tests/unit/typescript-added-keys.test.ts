import { describe, expect, it } from "vite-plus/test";
import { desugar } from "../../src/contracts/desugar";
import { TlaTypeScriptError } from "../../src/errors";
import { compileSymbolicProofSpec } from "../../src/typescript/symbolic/proof";

const ASSUMPTION = "work changes nothing that the laws and the contracts read";

const READING_AT = "[step, 2].at(0) === step";
const MAP = "[step].map((one) => one).length === 1";
const MAX = "Math.max(step, 1) < 2";
const TRUNC = "Math.trunc(step) === step";
const OWN = 'Object.hasOwn({ step }, "step")';
const CONCAT = "[step].concat([2]).length === 2";

const prove = (code: string, law: string) => {
  const text = `import { TLA } from "tla";
${code}
export const holds = TLA.forall((step: 0 | 1) => ${law});`;
  try {
    const source = desugar(text, "/spec.ts", "prove");
    const spec = compileSymbolicProofSpec({ source, fileName: "/spec.ts", files: new Map() });
    const claim = /\nholds ==\n([\s\S]*?)\n\n/.exec(spec.source)?.[1].trim();
    return { claim, assumptions: spec.assumptions ?? [] };
  } catch (error) {
    if (error instanceof TlaTypeScriptError) return { claim: "refused", assumptions: [] };
    throw error;
  }
};

const run = (body: string, setup = "", parameters = "") =>
  `${setup}
export const work = async (${parameters}): Promise<void> => { await null; ${body} };`;

const ADD_IF_MISSING =
  "const define = (target: any, key: string, value: unknown) => { if (!(key in target)) target[key] = value; };";
const LEAVE_IF_PRESENT =
  "function define(target: any, key: string, value: unknown) { if (key in target) return; Object.defineProperty(target, key, { value }); }";
const PUT = "const put = (target: any, key: string) => { target[key] = () => 7; };";
const EXTRAS = "const extras: any = { extra: () => 7, max: () => 7 };";

describe("laws beside an export that adds keys to JavaScript's own objects", () => {
  it.each([
    ["if (!Array.prototype.at) Array.prototype.at = (() => 7) as any;", [READING_AT, MAP, CONCAT]],
    ['if (!("at" in Array.prototype)) (Array.prototype as any).at = () => 7;', [READING_AT, MAP]],
    [
      'if (typeof Array.prototype.at !== "function") { Array.prototype.at = (() => 7) as any; }',
      [READING_AT],
    ],
    ["if (Array.prototype.at === undefined) Array.prototype.at = (() => 7) as any;", [READING_AT]],
    ["if (Array.prototype.at) return; Array.prototype.at = (() => 7) as any;", [READING_AT]],
    ["if (Array.prototype.at) { } else Array.prototype.at = (() => 7) as any;", [READING_AT]],
    ["Array.prototype.at ||= (() => 7) as any;", [READING_AT]],
    ["Array.prototype.at || (Array.prototype.at = (() => 7) as any);", [READING_AT]],
    ["Math.trunc = Math.trunc || (() => 7);", [TRUNC]],
    ["Math.trunc = Math.trunc ? Math.trunc : () => 7;", [TRUNC]],
    ["if (!Object.hasOwn) (Object as any).hasOwn = () => 7;", [OWN]],
    [
      'if (!Object.prototype.hasOwnProperty.call(Array.prototype, "at")) Array.prototype.at = (() => 7) as any;',
      [READING_AT],
    ],
    ['for (const key of ["extra", "other"]) (Math as any)[key] = 1;', [MAX, MAP]],
    ['for (const key of ["extra", "max"]) if (!(key in Math)) (Math as any)[key] = 1;', [MAX]],
    [
      'for (const key of ["extra", "max"]) { if (key in Math) continue; (Math as any)[key] = 1; }',
      [MAX],
    ],
    ['["extra", "other"].forEach((key) => { (Array.prototype as any)[key] = 1; });', [MAP, CONCAT]],
    ["Object.defineProperties(Array.prototype, { extra: { value: 1 } });", [MAP, CONCAT]],
    ["Object.setPrototypeOf(Math, { extra: 7 });", [MAX, MAP]],
    ['(Array.prototype as any)[Symbol("own")] = 1;', [MAP, CONCAT]],
  ])("prove them beside %s", (body, laws) => {
    for (const law of laws) {
      const proof = prove(run(body), law);
      expect(proof.claim).toBe("TRUE");
      expect(proof.assumptions).toContain(ASSUMPTION);
    }
  });

  it.each([
    ['define(Array.prototype, "at", () => 7); define(Math, "trunc", () => 7);', ADD_IF_MISSING],
    [
      'define(Array.prototype, "at", () => 7); define(Object, "hasOwn", () => 7);',
      LEAVE_IF_PRESENT,
    ],
    ['put(Math, "extra"); put(Object.prototype, "extra");', PUT],
    [
      "for (const [key, value] of Object.entries(extras)) if (!(key in Math)) (Math as any)[key] = value;",
      EXTRAS,
    ],
  ])("prove them beside %s with a helper or a table", (body, setup) => {
    for (const law of [READING_AT, MAP, MAX, TRUNC, OWN]) {
      expect(prove(run(body, setup), law).claim).toBe("TRUE");
    }
  });

  it("prove them where the key is a parameter that the code checks", () => {
    const body = "if (!(key in Array.prototype)) (Array.prototype as any)[key] = 7;";
    for (const law of [READING_AT, MAP, CONCAT]) {
      expect(prove(run(body, "", "key: string"), law).claim).toBe("TRUE");
    }
  });

  it.each([
    ["if (Array.prototype.at) Array.prototype.at = (() => 7) as any;", "", READING_AT],
    ['if ("at" in Array.prototype) Array.prototype.at = (() => 7) as any;', "", READING_AT],
    ['if (!("extra" in Array.prototype)) Array.prototype.at = (() => 7) as any;', "", READING_AT],
    ["if (!Array.prototype.at) { } else Array.prototype.at = (() => 7) as any;", "", READING_AT],
    ["Math.trunc = Math.trunc && (() => 7);", "", TRUNC],
    ["Math.trunc = Math.trunc ? () => 7 : Math.trunc;", "", TRUNC],
    ['for (const key of ["extra", "max"]) (Math as any)[key] = () => 7;', "", MAX],
    ['["extra", "map"].forEach((key) => { (Array.prototype as any)[key] = () => 7; });', "", MAP],
    ['put(Math, "extra"); put(Math, "max");', PUT, MAX],
    ["for (const [key, value] of Object.entries(extras)) (Math as any)[key] = value;", EXTRAS, MAX],
    ["Object.assign(Math, extras);", EXTRAS, MAX],
    ["Object.defineProperties(Math, { max: { value: () => 7 } });", "", MAX],
    ["if (!Array.prototype.at) (Array.prototype as any).at = 1;", "", "!('at' in [step])"],
  ])("refuse them beside %s", (body, setup, law) => {
    expect(prove(run(body, setup), law).claim).not.toBe("TRUE");
  });

  it.each([
    ["Object.assign(Math, {});", ""],
    ["void Object.assign(Math, {});", ""],
    ["(Object.assign(Math, {}), 1);", ""],
    ["step > 0 ? Object.assign(Math, {}) : 1;", "const step = 1;"],
    ["await get();", "const get = async (): Promise<any> => Object.assign(Math, {});"],
    ["step > 0 && Object.assign(Math, {});", "const step = 1;"],
    ["get();", "const get = (): any => Object.assign(Math, {});"],
    ["get();", "function get(): any { return Object.assign(Math, {}); }"],
    ["[1].forEach(() => Object.assign(Math, {}));", ""],
  ])("prove them beside %s, which drops the object", (body, setup) => {
    const code = run(`${body} value.max = () => 7;`, setup, "value: { max: unknown }");
    expect(prove(code, MAX).claim).toBe("TRUE");
  });

  it.each([
    ["const box: any = Object.assign(Math, {}); box.max = () => 7;", ""],
    ["const box: any = Object.defineProperties(Math, {}); box.max = () => 7;", ""],
    ["const box: any = 1 && Object.assign(Math, {}); box.max = () => 7;", ""],
    ["get().max = () => 7;", "const get = (): any => Object.assign(Math, {});"],
    ["get().max = () => 7;", "function get(): any { return Object.assign(Math, {}); }"],
    [
      "(await get()).max = () => 7;",
      "const get = async (): Promise<any> => Object.assign(Math, {});",
    ],
    [
      "get(2).max = () => 7;",
      "const get = (left: number): any => left > 0 ? get(left - 1) : Object.assign(Math, {});",
    ],
    ["give(Math).max = () => 7;", "const give = (target: any) => Object.assign(target, {});"],
  ])("refuse them beside %s, which keeps the object", (body, setup) => {
    expect(prove(run(body, setup), MAX).claim).toBe("refused");
  });

  it.each([
    "(Math as any).extra = 1;",
    "Object.assign(Math, { extra: 1 });",
    'for (const key of ["extra", "other"]) (Math as any)[key] = 1;',
    'if (!("extra" in Math)) (Math as any).extra = 1;',
  ])("refuse a law that lists the keys of Math beside %s", (body) => {
    const listKeys = (host: string, count: number) =>
      `(() => { let count = 0; for (const key in ${host}) count += 1; return count === ${count}; })()`;
    expect(prove(run(body), listKeys("Math", 0)).claim).toBe("refused");
    expect(prove(run(body), listKeys("JSON", 0)).claim).toBe("TRUE");
    expect(prove(run(body), listKeys("[step]", 1)).claim).toBe("TRUE");
    const extend = run(body.replaceAll("Math", "Array.prototype"));
    expect(prove(extend, listKeys("[step]", 1)).claim).toBe("refused");
  });

  it("refuse a law that reads an object whose table the export changes", () => {
    const code = run("table.Math[key] = 5;", "const table: any = { Math };", "key: string");
    expect(prove(code, MAX).claim).toBe("refused");
  });

  it("tell a function's own length from the length of a list", () => {
    const code = run("(Map as any)[key] = 5;", "", "key: string");
    expect(prove(code, MAP).claim).toBe("TRUE");
    expect(prove(code, CONCAT).claim).toBe("TRUE");
    const define = run('Object.defineProperty(Map, "length", { value: 5 });');
    expect(prove(define, MAP).claim).toBe("TRUE");
    expect(prove(define, "Map.length === 0 && step < 2").claim).toBe("refused");
  });

  it("refuse them where the key is a parameter that the code doesn't check", () => {
    const code = run("(Math as any)[key] = 7;", "", "key: string");
    expect(prove(code, MAX).claim).toBe("refused");
    expect(prove(code, MAP).claim).toBe("TRUE");
  });

  it("refuse a read of a key that the export may add", () => {
    const code = run('for (const key of ["extra", "other"]) (Math as any)[key] = 1;');
    expect(prove(code, "(Math as any).extra === undefined && step < 2").claim).toBe("refused");
    expect(prove(code, "(Math as any).third === undefined && step < 2").claim).toBe("TRUE");
  });
});

describe("laws beside an export that replaces a built-in under a computed name", () => {
  const LOOP = "for (const name of names) (Math as any)[name] = () => 7;";
  const KEYS = "for (const name of Object.keys(all)) (Math as any)[name] = () => 7;";

  const forms: [string, string, string][] = [
    ["a list", 'const names: string[] = ["NAME"];', LOOP],
    ["a list that grows", 'const names: string[] = []; names.push("NAME");', LOOP],
    [
      "a list that another export fills",
      'const names: string[] = ["min"]; export const add = () => { names.push("NAME"); };',
      LOOP,
    ],
    [
      "a list whose element changes",
      'const names: string[] = ["min"]; export const add = () => { names[0] = "NAME"; };',
      LOOP,
    ],
    ["a frozen list", 'const names = Object.freeze(["NAME"]);', LOOP],
    ["an object", "const all: Record<string, number> = { NAME: 1 };", KEYS],
    [
      "an object that gets a field",
      "const all: Record<string, number> = { min: 1 }; export const add = () => { all.NAME = 1; };",
      KEYS,
    ],
    [
      "an object that Object.assign fills",
      "const all: Record<string, number> = { min: 1 }; export const add = () => { Object.assign(all, { NAME: 1 }); };",
      KEYS,
    ],
    ["an element of a list", 'const names = ["NAME"];', "(Math as any)[names[0]] = () => 7;"],
    [
      "a field of an object",
      'const held = { first: "NAME" };',
      "(Math as any)[held.first] = () => 7;",
    ],
    [
      "a variable that changes",
      'let name = "min"; export const add = () => { name = "NAME"; };',
      "(Math as any)[name] = () => 7;",
    ],
    [
      "a parameter",
      "const put = (name: string): void => { (Math as any)[name] = () => 7; };",
      'put("min"); put("NAME");',
    ],
    ["a joined constant", 'const name = "NA" + "ME";', "(Math as any)[name] = () => 7;"],
  ];

  it.each(forms)("read the name from %s", (_name, setup, body) => {
    const fill = (text: string, name: string) =>
      text
        .replaceAll("NAME", name)
        .replace('"NA" + "ME"', `"${name.slice(0, 2)}" + "${name.slice(2)}"`);
    expect(prove(run(fill(body, "min"), fill(setup, "min")), MAX).claim).toBe("TRUE");
    expect(prove(run(fill(body, "max"), fill(setup, "max")), MAX).claim).not.toBe("TRUE");
  });

  it.each([
    [
      "an alias",
      'const names: string[] = ["min"]; const more = names; export const add = () => { more.push("max"); };',
      LOOP,
    ],
    [
      "splice",
      'const names: string[] = ["min"]; export const add = () => { names.splice(0, 1, "max"); };',
      LOOP,
    ],
    [
      "fill",
      'const names: string[] = ["min"]; export const add = () => { names.fill("max"); };',
      LOOP,
    ],
    [
      "Object.defineProperty",
      'const names: string[] = ["min"]; export const add = () => { Object.defineProperty(names, 0, { value: "max" }); };',
      LOOP,
    ],
    [
      "Reflect.set",
      'const names: string[] = ["min"]; export const add = () => { Reflect.set(names, 0, "max"); };',
      LOOP,
    ],
    [
      "a destructuring assignment",
      'const names: string[] = ["min"]; export const add = () => { [names[0]] = ["max"]; };',
      LOOP,
    ],
    [
      "a callback that gets the list",
      'const names: string[] = ["min"]; export const add = () => { names.forEach((_name, _index, whole) => { if (whole.length < 2) whole.push("max"); }); };',
      LOOP,
    ],
    [
      "a function that gets the list",
      'const names: string[] = ["min"]; const put = (held: string[]) => { held.push("max"); }; export const add = () => { put(names); };',
      LOOP,
    ],
    ["a spread list", 'const more = ["max"]; const names = ["min", ...more];', LOOP],
    ["a caller that gets the list", 'export const names: string[] = ["min"];', LOOP],
    [
      "a method of the object",
      "const all: any = { min: 1, add() { this.max = 1; } }; export const add = () => { all.add(); };",
      KEYS,
    ],
    [
      "an alias of the object",
      "const all: any = { min: 1 }; const more = all; export const add = () => { more.max = 1; };",
      KEYS,
    ],
    [
      "a prototype in for…in",
      "const all: any = { min: 1, __proto__: { max: 1 } };",
      "for (const name in all) (Math as any)[name] = () => 7;",
    ],
    [
      "a cast type",
      'const name = JSON.parse("\\"max\\"") as "min";',
      "(Math as any)[name] = () => 7;",
    ],
    ["a compound assignment", 'let name = "ma";', 'name += "x"; (Math as any)[name] = () => 7;'],
    [
      "a loop variable",
      'let name = "min";',
      'for (name of ["max"]) (Math as any)[name] = () => 7;',
    ],
    [
      "a call through apply",
      "const put = (name: string): void => { (Math as any)[name] = () => 7; };",
      'put("min"); put.apply(null, ["max"]);',
    ],
    [
      "a check whose name changes",
      "",
      'let name = "a"; if (!(name in Math)) { name = "max"; (Math as any)[name] = () => 7; }',
    ],
  ])("don't trust the text where the name comes through %s", (_name, setup, body) => {
    expect(prove(run(body, setup), MAX).claim).not.toBe("TRUE");
  });
});

describe("laws beside a statement that runs Object.assign through another function", () => {
  const load = (part: string) => `const box: any = { count: 0 };
export const load = (text: string): number => {
  let sum = 0;
  for (const unit of text) { ${part} sum += unit.length; }
  return sum;
};`;

  it.each([
    "Object.assign.apply(null, [TARGET, { max: () => 5 }]);",
    "Object.assign.apply(Object, [TARGET, { max: () => 5 }]);",
    "Object.assign.call(null, TARGET, { max: () => 5 });",
    "Reflect.apply(Object.assign, null, [TARGET, { max: () => 5 }]);",
    'Object.defineProperty.call(Object, TARGET, "max", { value: () => 5 });',
    'Reflect.apply(Object.defineProperty, Object, [TARGET, "max", { value: () => 5 }]);',
    'Reflect.set.apply(Reflect, [TARGET, "max", () => 5]);',
  ])("read the target of %s", (part) => {
    const given = part.replace("TARGET", "box");
    const shared = part.replace("TARGET", "Math as any");
    expect(prove(load(given), MAX).claim).toBe("TRUE");
    expect(prove(load(shared), MAX).claim).not.toBe("TRUE");
  });

  it.each([
    "(Object.assign as any).call(...[null, Math], box, { max: () => 5 });",
    "Reflect.apply(Object.assign, ...[null, [Math, { max: () => 5 }]], [box]);",
    "const list: any = [null, [Math, { max: () => 5 }]]; Reflect.apply(Object.assign, ...list, [box]);",
    "const list: any = [Math]; Object.assign(...list, box, { max: () => 5 });",
    "const list: any = [null, Math]; Object.assign.call(...list, box, { max: () => 5 });",
    "Object.assign(...[Math, { max: () => 5 }]);",
    "Object.assign.apply(null, [...[Math], { max: () => 5 }]);",
    "(Object.assign as any).apply(...[null, [Math, { max: () => 5 }]], [box]);",
    "(Reflect as any).apply(Object.assign, ...[null, [Math, { max: () => 5 }]], [box]);",
    "const list: any = [Math, { max: () => 5 }]; Object.assign.apply(null, list);",
    "Object.assign.call.call(Object.assign, null, Math, { max: () => 5 });",
    "(Object.assign.call(null, Math) as any).max = () => 5;",
  ])("don't take another argument for the target of %s", (part) => {
    expect(prove(load(part), MAX).claim).not.toBe("TRUE");
  });

  it.each([
    "Object.assign.call(null, box, ...[{ max: () => 5 }]);",
    "const extra: any[] = [{ max: () => 5 }]; Object.assign.call(null, box, ...extra);",
    "Object.assign(...([box, { max: () => 5 }] as const));",
    "Object.assign.apply(null, [...[box], { max: () => 5 }]);",
  ])("find the target beside a spread list in %s", (part) => {
    expect(prove(load(part), MAX).claim).toBe("TRUE");
  });
});

describe("contracts beside an export that locks an object and gets a function", () => {
  const isProved = (body: string, claim: string) => {
    const source = desugar(
      `import { TLA } from "tla"; const build = () => ({ b: 7 });
export const lock = (given: { a: number }, step: () => void): any => { ${body} };
export const read = (step: 0 | 1): boolean => ${claim};
TLA.contract(read, ({ exit }) => exit.ok && exit.value === true);`,
      "/spec.ts",
      "prove",
    );
    try {
      const spec = compileSymbolicProofSpec({ source, fileName: "/spec.ts", files: new Map() });
      return /\nreadContract\w*(?:\([^)]*\))? ==\n {2}TRUE\n/.test(spec.source);
    } catch (error) {
      if (error instanceof TlaTypeScriptError) return false;
      throw error;
    }
  };

  it.each([
    "return Object.getPrototypeOf(Object.freeze({ b: 7 }));",
    "return Reflect.getPrototypeOf(Object.seal([1, 2]));",
    'return Object.getOwnPropertyDescriptor(Object.freeze(build()), "b");',
    "const made = Object.freeze({ b: 7 }); return Object.getOwnPropertyDescriptors(made);",
    "Object.freeze(given); return Object.getPrototypeOf(given);",
    "Object.freeze(Math); return Object.getPrototypeOf(given);",
    "Object.freeze(Array.prototype); return Object.getPrototypeOf(given);",
    "return Object.getPrototypeOf(Object.getPrototypeOf(Object.freeze([1])));",
  ])("keep Math.max beside %s", (body) => {
    expect(isProved(body, MAX)).toBe(true);
  });

  it.each([
    "(Object.seal(Math) as any).max = () => 5;",
    "const held: any = Object.seal(Math); held.max = () => 5; return Object.getPrototypeOf(given);",
    "Object.assign(Object.seal(Math), { max: () => 5 });",
    "const held: any = Object.seal({ inner: Math }); held.inner.max = () => 5;",
  ])("lose Math.max beside %s", (body) => {
    expect(isProved(body, MAX)).toBe(false);
    expect(isProved(body, "Math.min(step, 1) < 2")).toBe(true);
  });

  it("lose Array.from where the constructor of a locked list is written", () => {
    const body = "const { constructor: made }: any = Object.freeze([1]); made.from = () => 5;";
    expect(isProved(body, "Array.from([step])[0] === step")).toBe(false);
    expect(isProved(body, "step < 2")).toBe(true);
  });

  it("lose Array.prototype.at where a locked prototype is written", () => {
    const body = "const held: any = Object.seal(Object.getPrototypeOf([1])); held.at = () => 5;";
    expect(isProved(body, READING_AT)).toBe(false);
    expect(isProved(body, MAX)).toBe(true);
  });
});
