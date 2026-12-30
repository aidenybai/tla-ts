import { stripTypeScriptTypes } from "node:module";
import { describe, expect, it } from "vite-plus/test";
import { desugar } from "../../src/contracts/desugar";
import { TlaTypeScriptError } from "../../src/errors";
import { check } from "../../src/parallel";
import { compileSymbolicProofSpec } from "../../src/typescript/symbolic/proof";

interface Program {
  parameter: string;
  samples: readonly unknown[];
  body: string;
}

const compileSource = (source: string) =>
  compileSymbolicProofSpec({
    source: desugar(source, "spec.ts", "prove"),
    fileName: "spec.ts",
  }).source;

const compile = (program: Program, claim: string) =>
  compileSource(`import { TLA } from "tla";
let count = 0;
let kept: number[] = [];
const holder = { list: [] as number[] };
export const step = () => {
  count = 1 - count;
};
export const put = (${program.parameter}) => {
  ${program.body}
};
TLA.contract(put, ({ args, exit, pre }) => ${claim});
`);

const isProved = async (program: Program, claim: string) => {
  const found = (() => {
    try {
      return /\nputContract[^\n]* ==\n[\s\S]*?\n\nTHEOREM ([^\n]*)\n/.exec(compile(program, claim));
    } catch (error) {
      if (error instanceof TlaTypeScriptError) return null;
      throw error;
    }
  })();
  if (found === null) return false;
  const theorem = found[1].replaceAll("\\in Int", "\\in -5..5").replaceAll("\\in Nat", "\\in 0..5");
  const definition = found[0].slice(0, found[0].indexOf("\n\nTHEOREM"));
  const printed: string[] = [];
  await check({
    source: `---- MODULE Claim ----
EXTENDS Integers, TLC
VARIABLE turn
${definition}
ASSUME PrintT(${theorem})
Start == turn = 0
Stay == UNCHANGED turn
====`,
    config: "INIT Start\nNEXT Stay",
    onPrint: (text) => printed.push(text),
  });
  return printed.join("") === "TRUE";
};

const holdsInNode = (program: Program, claim: string) => {
  const put = Function(
    `${stripTypeScriptTypes(`function put(${program.parameter}) { ${program.body} }`)}; return put;`,
  )();
  const isTrue = Function("args", "exit", `return ${claim};`);
  return program.samples.every((sample) => {
    let exit: unknown;
    try {
      exit = { ok: true, value: put(sample) };
    } catch (error) {
      exit = { ok: false, error };
    }
    return isTrue([sample], exit);
  });
};

const createStartProgram = (body: string): Program => ({
  parameter: "start: number",
  samples: [-5, -4, -3, -2, -1, 0, 1, 2, 3, 4, 5],
  body,
});

const createChoiceProgram = (body: string): Program => ({
  parameter: "isOwn: boolean",
  samples: [true, false],
  body: `const pattern: any = /a/g; ${body}`,
});

const createPlainProgram = (body: string): Program => ({
  parameter: "_size: number",
  samples: [0, 1],
  body,
});

const createNoteProgram = (body: string): Program => ({
  parameter: "note: unknown",
  samples: [undefined, null, 0, 5, NaN, "", "a", true, Symbol("a"), Symbol.for("a"), 1n, {}, []],
  body,
});

const createHeldProgram = (body: string): Program => ({
  parameter: 'held: { kind: "a" | "b" }',
  samples: [{ kind: "a" }, { kind: "b" }],
  body: `if (held.kind === "b") { ${body} } return 1;`,
});

const createKeepingSource = (code: string, rest: string) => `import { TLA } from "tla";
${code}
export function put(held: { n: number }) {
  "a".localeCompare("b");
  ${rest}
  return held.n;
}
TLA.contract(put, ({ args, pre }) => pre(() => args[0].n) === args[0].n);
`;

const createCallProgram = (body: string): Program => ({
  parameter: "note: unknown",
  samples: [
    0,
    -1,
    5,
    "1",
    {},
    1n,
    Symbol("a"),
    { valueOf: () => 1 },
    {
      valueOf: () => {
        throw new RangeError("a caller's error");
      },
    },
  ],
  body,
});

const SPLIT = '"bab".split(pattern).length';
const MATCH = '[..."aa".matchAll(pattern)].length';

const listClaims = (): [string, Program, string, string][] => [
  ...[
    [
      "return [1, 2, 3].includes(1, start) ? 1 : 2;",
      "exit.value === 1 || exit.value === 2",
      "exit.value === 1",
    ],
    ["return [1, 2, 3].includes(4, start);", "exit.value === false", "exit.value === true"],
    [
      "return start >= -3 && start <= 0 ? [7, 8, 9].includes(7, start) : true;",
      "(args[0] !== -3 && args[0] !== 0) || exit.value === true",
      "exit.value === true",
    ],
    [
      "return start === -1 || start === 2 ? [1, 2, 1].indexOf(1, start) : 2;",
      "exit.value === 2",
      "exit.value === 0",
    ],
    [
      "return start > 2 ? [1, 2, 1].indexOf(1, start) : -1;",
      "exit.value === -1",
      "exit.value === 2",
    ],
    [
      "return start === -4 ? [1, 2, 1].indexOf(1, start) : 0;",
      "exit.value === 0",
      "exit.value === -1",
    ],
    [
      "return new Uint8Array([1, 2]).includes(1, start) ? 1 : 2;",
      "exit.value > 0",
      "exit.value === 1",
    ],
  ].map((row): [string, Program, string, string] => [
    row[0],
    createStartProgram(row[0]),
    row[1],
    row[2],
  ]),
  ...[SPLIT, MATCH].flatMap((use) =>
    [
      [
        `if (isOwn) pattern.constructor = 5; return ${use};`,
        "args[0] ? !exit.ok : exit.value === 2",
        "exit.ok",
      ],
      [
        `pattern.constructor = isOwn ? RegExp : Map; return ${use};`,
        "!args[0] || exit.value === 2",
        "exit.ok",
      ],
      [
        `pattern.constructor = isOwn ? RegExp : undefined; return ${use};`,
        "exit.ok && exit.value === 2",
        "!exit.ok",
      ],
      [
        `pattern.constructor = isOwn ? { [Symbol.species]: RegExp } : RegExp; return ${use};`,
        "exit.ok && exit.value === 2",
        "exit.value === 1",
      ],
      [
        `pattern.constructor = isOwn ? { [Symbol.species]: null } : {}; return ${use};`,
        "exit.ok && exit.value === 2",
        "!exit.ok",
      ],
      [
        `Object.defineProperty(pattern, "constructor", { get: () => (isOwn ? RegExp : 5) }); return ${use};`,
        "args[0] ? exit.value === 2 : !exit.ok",
        "exit.ok",
      ],
      [
        `if (isOwn) Object.defineProperty(pattern, "flags", { value: "gi" }); return ${use.replace("bab", "bAb").replace('"aa"', '"aA"')};`,
        "exit.value === (args[0] ? 2 : 1)",
        "exit.value === 1",
      ],
      [
        `pattern.lastIndex = isOwn ? 1 : 0; return ${use};`,
        use === SPLIT ? "exit.value === 2" : "exit.value === (args[0] ? 1 : 2)",
        use === SPLIT ? "exit.value === 1" : "exit.value === 2",
      ],
    ].map((row): [string, Program, string, string] => [
      row[0],
      createChoiceProgram(row[0]),
      row[1],
      row[2],
    ]),
  ),
  ...[
    [
      "[1, 2].concat({ [Symbol.isConcatSpreadable]: true, length: 2 ** 53, 0: 5 } as never); return 1;",
      "!exit.ok && exit.error instanceof TypeError",
      "exit.ok",
    ],
    ["return [1, 2].values().toArray().length;", "exit.value === 2", "exit.value !== 2"],
    [
      "return new Map([[1, 2]]).keys().toArray()[0];",
      "exit.value === 1",
      "exit.value === undefined",
    ],
    ["return RegExp[Symbol.species] === RegExp;", "exit.value", "!exit.value"],
    [
      "class Mine extends RegExp {} const made = new Mine('a', 'g'); return made instanceof Mine && made.flags === 'g' && 'bab'.split(made).length === 2;",
      "exit.value",
      "!exit.value",
    ],
    [
      "const make = new Proxy(class Box { size = 2; }, {}); return new make().size;",
      "exit.value === 2",
      "exit.value === undefined",
    ],
    [
      "const add = new Proxy((left: number, right: number) => left + right, { apply: (_target, _self, inputs) => inputs.length }); return add(5, 6);",
      "exit.value === 2",
      "exit.value === 11",
    ],
    [
      "const make = new Proxy(class Box {}, { construct: () => 5 as never }); return new make();",
      "!exit.ok",
      "exit.ok",
    ],
    [
      "const call = new Proxy(() => 1, {}); return typeof call + Object.prototype.toString.call(call) + Function.prototype.toString.call(call);",
      "exit.value === 'function[object Function]function () { [native code] }'",
      "exit.value === 'object'",
    ],
    ["return Number.prototype.valueOf.call({} as never);", "!exit.ok", "exit.ok"],
    [
      "return new Proxy((Object.prototype.valueOf as any).call('ab'), {}).valueOf();",
      "!exit.ok",
      "exit.ok",
    ],
    [
      "return [1].concat({ [Symbol.isConcatSpreadable]: true, length: 2, 1: 6 } as never);",
      "exit.value.length === 3 && !(1 in exit.value) && exit.value[2] === 6",
      "1 in exit.value",
    ],
    [
      "return [1].concat({ [Symbol.isConcatSpreadable]: true, length: 3, 0: 6 } as never).length;",
      "exit.value === 4",
      "exit.value === 2",
    ],
    [
      "const { createHash } = process.getBuiltinModule('node:crypto'); const made = createHash('sha1').update('a'); return made.copy().update('b').digest('hex') === createHash('sha1').update('ab').digest('hex');",
      "exit.value",
      "!exit.value",
    ],
    [
      "return Object.keys(process.getBuiltinModule('node:crypto').createHash('sha1')).length;",
      "exit.value >= 0",
      "exit.value > 50",
    ],
    [
      "return process.getBuiltinModule('node:diagnostics_channel').channel(Symbol.for('a')).hasSubscribers;",
      "exit.value === false",
      "exit.value === true",
    ],
  ].map((row): [string, Program, string, string] => [
    row[0],
    createPlainProgram(row[0]),
    row[1],
    row[2],
  ]),
  ...[
    [
      'if (typeof note === "string") new WeakSet().add(note as never); return 1;',
      "args[0] !== undefined || exit.ok",
      "exit.ok",
    ],
    [
      "if (note === null) new WeakSet().add(note as never); return 1;",
      'typeof args[0] !== "string" || exit.ok',
      "exit.ok",
    ],
  ].map((row): [string, Program, string, string] => [
    row[0],
    createNoteProgram(row[0]),
    row[1],
    row[2],
  ]),
  ...[
    [
      "return [1, 2].includes(1, note as never);",
      "!exit.ok || typeof exit.value === 'boolean'",
      "!exit.ok || exit.value",
    ],
    ["return [1, 2].includes(3, note as never);", "!exit.ok || exit.value === false", "exit.ok"],
    [
      "const list = [1, 2]; try { list.indexOf(2, note as never); } catch { return 2; } return list.length;",
      "exit.ok && exit.value === 2",
      "exit.value === 1",
    ],
  ].map((row): [string, Program, string, string] => [
    row[0],
    createCallProgram(row[0]),
    row[1],
    row[2],
  ]),
  ...[
    "[1, 2].values().flatMap(() => [1]);",
    "Object.getOwnPropertySymbols('abc');",
    "new URL('http://a').host;",
    "Buffer.from('a').toString('hex');",
  ].map((body): [string, Program, string, string] => [
    body,
    createHeldProgram(body),
    'args[0].kind === "b" || exit.value === 1',
    'args[0].kind === "a"',
  ]),
];

type WrittenExport = readonly [name: string, before: string, start: string, after: string];
const EXPORTS: readonly WrittenExport[] = [
  ["export { put }", "", "function put", "export { put };"],
  ["export { put as change }", "", "function put", "export { put as change };"],
  ["export default put", "", "function put", "export default put;"],
  [
    "an overload",
    "export function put(held: { n: number }, more: number): number;\nexport function put(held: { n: number }): number;",
    "export function put",
    "",
  ],
];

describe("contracts whose code uses a built-in in an unusual way", () => {
  it.each(listClaims())(
    "proves what holds and not what doesn't: %s",
    async (_body, program, right, wrong) => {
      expect(holdsInNode(program, right)).toBe(true);
      expect(await isProved(program, right)).toBe(true);
      expect(holdsInNode(program, wrong)).toBe(false);
      expect(await isProved(program, wrong)).toBe(false);
    },
  );

  it("proves a call that adds a property to a constructor of JavaScript", async () => {
    const program = createPlainProgram("Object.assign(RegExp, { added: 1 }); return 1;");
    expect(await isProved(program, "exit.value === 1")).toBe(true);
    expect(await isProved(program, "exit.value === 2")).toBe(false);
  });

  it.each([
    "const was = (RegExp as any).added; Object.assign(RegExp, { added: 1 }); return was === undefined;",
    "Object.assign(RegExp, { added: kept }); kept.push(1); return kept.length === 1;",
    "Object.assign(RegExp, { added: kept }); return kept.length === 1;",
    "class Mine extends RegExp { get flags() { return 'g'; } } return 'bb'.replace(new Mine('b'), 'c') === 'cb';",
    "const pattern: any = /a/g; pattern.constructor = { [Symbol.species]: function () { return /b/g; } }; return [...'aab'.matchAll(pattern)].length === 2;",
  ])("refuses what another call or a class may change: %s", async (body) => {
    expect(await isProved(createPlainProgram(body), "exit.value")).toBe(false);
  });

  it.each([
    "const was = count; [1, 2].includes(1, note as never); return was === count;",
    "const mine = [1, 2]; kept = mine; mine.includes(1, note as never); return mine.length === 2;",
    "const mine = [1, 2]; holder.list = mine; mine.includes(1, note as never); return mine.length === 2;",
    "[1, 2].includes(1, note as never); return holder.list.length === 0;",
  ])("refuses what the code of a caller's object may change: %s", async (body) => {
    expect(await isProved(createCallProgram(body), "!exit.ok || exit.value")).toBe(false);
  });

  it.each([
    [
      "const was = held.size; [1, 2].includes(1, held.note as never); return held.size === was;",
      "!exit.ok || exit.value",
    ],
    [
      "const mine = [1, 2]; held.list = mine; mine.includes(1, held.note as never); return mine.length;",
      "!exit.ok || exit.value === 2",
    ],
  ])("refuses what a caller's object changes as it converts itself: %s", async (body, claim) => {
    const held: { size: number; list: number[]; note: object } = {
      size: 1,
      list: [],
      note: {
        valueOf: () => {
          held.size++;
          held.list.push(3);
          return 0;
        },
      },
    };
    const program = {
      parameter: "held: { size: number; list: number[]; note: unknown }",
      samples: [held],
      body,
    };
    expect(holdsInNode(program, claim)).toBe(false);
    expect(await isProved(program, claim)).toBe(false);
  });

  it("proves what pre reads from before a caller's code ran", async () => {
    const program = {
      parameter: "held: { size: number; note: unknown }",
      samples: [],
      body: "const was = held.size; [1, 2].includes(1, held.note as never); return was;",
    };
    expect(await isProved(program, "!exit.ok || exit.value === pre(() => args[0].size)")).toBe(
      true,
    );
    expect(await isProved(program, "!exit.ok || exit.value === args[0].size")).toBe(false);
  });

  it("refuses TLA.modifies of a call that runs a caller's code", async () => {
    const program = createCallProgram("[1, 2].includes(1, note as never); return 1;");
    expect(await isProved(program, "exit.value === 1 || !exit.ok")).toBe(true);
    expect(await isProved(program, "TLA.modifies(() => [])")).toBe(false);
  });

  it.each([
    ["held.kind = 'a';", 'held: { kind: "a" | "b" }'],
    ["Object.assign(held, { kind: 'a' });", 'held: { kind: "a" | "b" }'],
    ["globalThis.dispatchEvent?.(new Event('a'));", 'held: { kind: "a" | "b" }'],
    ["process.emit('exit', 0);", 'held: { kind: "a" | "b" }'],
    ["String(held.note);", 'held: { kind: "a" | "b"; note: unknown }'],
    ["String(held);", 'held: { kind: "a" | "b" }'],
    ["held.run();", 'held: { kind: "a" | "b"; run: () => void }'],
    ["kept.push(1); held.toString();", 'held: { kind: "a" | "b" }'],
  ])(
    "refuses a caller's field after a refused call, where the program also runs %s",
    async (rest, parameter) => {
      const program = {
        parameter,
        samples: [],
        body: `if (held.kind === "b") { new Intl.Segmenter("en").segment("ab").containing(0); ${rest} return 2; } return 1;`,
      };
      expect(await isProved(program, 'args[0].kind === "b" || exit.value === 1')).toBe(false);
    },
  );

  it("proves a caller's field after a refused call that nothing can change it in", async () => {
    const program = createHeldProgram('new Intl.Segmenter("en").segment("ab").containing(0);');
    expect(await isProved(program, 'args[0].kind === "b" || exit.value === 1')).toBe(true);
    expect(await isProved(program, 'args[0].kind === "a" || exit.value === 1')).toBe(false);
  });

  it("proves a caller's field after a refused call beside code that keeps no object", () => {
    const source = createKeepingSource(
      "const table = { size: 1 }; export const give = () => { const made: any = {}; made.n = table.size; return Object.assign({}, made); };",
      "[1].map((one) => one + 1);",
    );
    expect(compileSource(source)).toContain("\nputContract ==\n  TRUE\n");
  });

  it("proves a caller's field after a refused call where a parameter may be missing", () => {
    const source = compileSource(`import { TLA } from "tla";
export const put = (held: { kind: "a" | "b" }, _size?: number) => {
  if (held.kind === "b") "a".localeCompare("b");
  return 1;
};
TLA.contract(put, ({ args, exit }) => args[0].kind === "b" || exit.value === 1);
`);
    expect(source).toContain("\nputContract ==\n  TRUE\n");
  });

  it.each(EXPORTS)(
    "reads a caller's field after a refused call by %s only if the function leaves it alone",
    (_name, before, start, after) => {
      const compileBody = (body: string) =>
        compileSource(`import { TLA } from "tla";
const change = (box: any) => { box.pop(); };
${before}
${start}(held: { n: number }): number {
  "a".localeCompare("b");
  ${body}
}
${after}
TLA.contract(put, ({ args, pre }) => pre(() => args[0].n) === args[0].n);
`);
      expect(compileBody("return held.n;")).toContain("\nputContract ==\n  TRUE\n");
      expect(() => compileBody("change(held); return 1;")).toThrow(TlaTypeScriptError);
    },
  );

  it.each([
    ["args.length <= 2", true],
    ["args.length >= 1", true],
    ["args[0] === args[0] || true", true],
    ["args.length === 2", false],
    ["args.length === 1", false],
    ["1 in args", false],
    ["Object.keys(args).length === 2", false],
  ])("knows the arguments that a caller may leave out: %s", (claim, isRight) => {
    const compileClaim = () =>
      compileSource(`import { TLA } from "tla";
export const put = (_first: number, _second?: number) => { "a".localeCompare("b"); };
TLA.contract(put, ({ args }) => ${claim});
`);
    if (isRight) expect(compileClaim()).toContain("\nputContract ==\n  TRUE\n");
    else expect(compileClaim).toThrow(TlaTypeScriptError);
  });

  it.each([
    ["", 'Function("run()")();'],
    ["export const give = () => new Proxy({ n: 0 }, { get: () => 1 });", ""],
    [
      'export const give = () => { const made: any = {}; made.__defineGetter__("n", () => 1); return made; };',
      "",
    ],
    ["", "([] as any).__proto__.push(5);"],
    ["const keep = () => 1;", "[].push.apply(keep as never, [5] as never);"],
    ["", "arguments[0].pop();"],
    ["const keep = () => 1;", "[].push.bind(keep as never)(5 as never);"],
    ["const keep = () => 1;", "[].push.call(keep as never, 5 as never);"],
    ['export const give = (): number => (() => 1).constructor("return 1")();', ""],
    ["export const give = () => Object.create(null, { n: { get: () => 1 } });", ""],
    ["export const give = () => Object.defineProperties({}, { n: { get: () => 1 } });", ""],
    ['export const give = () => Object.defineProperty({}, "n", { get: () => 1 });', ""],
    ['export const give = (): number => eval("1");', ""],
    [
      "const keep = () => 1;",
      'Object.getOwnPropertyDescriptor(Object, "as" + "sign")!.value(keep, { n: 5 });',
    ],
    [
      "const keep = () => 1;",
      "Object.values(Object.getOwnPropertyDescriptors(Object)).map((one) => one.value(keep, { n: 5 }));",
    ],
    ["", "Object.getPrototypeOf([]).push(5);"],
    ['export const give = (): number => (globalThis as any).run("a");', ""],
    ["", "(Array.prototype as any).push(5);"],
    ["const keep = () => 1;", "Object.setPrototypeOf(keep, { n: 5 });"],
    ["export const give = async () => 1;", ""],
    ["export const give = () => ({ get n() { return 1; } });", ""],
    ["class Keep { static kept = { n: 0 }; }", ""],
    ["class Keep { n = 0; bump = () => this.n++; } export const give = () => new Keep();", ""],
    ["export const give = function* () { yield 1; };", ""],
    ['import { channel } from "node:diagnostics_channel";', 'channel("a").publish({});'],
    ["", 'dispatchEvent(new Event("a"));'],
    ["const keep: any = () => 1;", "for (keep.n of [1]) { }"],
    ["const keep: any = () => 1;", "keep.n = 5;"],
    ["const keep: any = () => 1;", "[keep.n] = [5];"],
    ["const keep: any = () => 1;", "const made: any = { keep }; made.keep.n = 5;"],
    ["const keep: any = () => 1;", "let made: any = {}; made = keep; made.n = 5;"],
    ["const keep: any = () => 1;", "const made: any = [keep][0]; made.n = 5;"],
    ["const keep = () => 1;", "Object.assign(keep, { n: 5 });"],
    ["const keep = () => 1; const copy = Object.assign;", "copy(keep, { n: 5 });"],
    ["const keep = () => 1;", 'Reflect.set(keep, "n", 5);'],
    ["const keep = () => 1;", "Reflect.preventExtensions(keep);"],
    ["", '([] as any)["con" + "structor"].of(5);'],
    ["", 'const { ["con" + "structor"]: made }: any = []; made.of(5);'],
    ["const kept: number[] = [];", "kept.push(5);"],
    ["function $tlaKeep() { (Math as any).box = 5; }", "$tlaKeep();"],
    ["export const give = () => ((Math as any).box ??= { n: 0 });", ""],
    ["const both = (() => { let size = 0; return () => size++; })();", "both();"],
    ["export const kept = { n: 0 };", ""],
    ["export const give = (run: () => void) => { run(); };", ""],
    ["export const give = (box: { n: number }) => { box.n = 5; };", ""],
    ["export const give = (box: { n: number }) => [box];", ""],
    ["export const give = ({ list }: { list: number[] }) => { list.push(5); };", ""],
  ])("refuses a caller's field after a refused call beside %s %s", (code, rest) => {
    expect(() => compileSource(createKeepingSource(code, rest))).toThrow(TlaTypeScriptError);
  });

  it.each([
    [
      `export const put = () => {
  const made: any = new Proxy(() => 1, { construct: () => ({}) });
  try { new made(); return 2; } catch { return 1; }
};
TLA.contract(put, ({ exit }) => exit.value === 2);`,
      false,
    ],
    [
      `export const put = () => {
  const pattern: any = /a/g;
  pattern.constructor = { [Symbol.species]: function () { return /a/g; } };
  return "bab".split(pattern)[0] === "b";
};
TLA.contract(put, ({ exit }) => exit.value);`,
      true,
    ],
    [
      `export const put = (held: object) => {
  try { Number.prototype.valueOf.call(held); } catch { return 1; }
  return 2;
};
TLA.contract(put, ({ exit }) => exit.value === 1);`,
      true,
    ],
    [
      `export const put = (list: { n: number }, note: unknown) => {
  const was = Object.isFrozen(list);
  [1, 2].includes(1, note as never);
  return Object.isFrozen(list) === was;
};
TLA.contract(put, ({ exit }) => !exit.ok || exit.value);`,
      true,
    ],
    [
      `export const put = (_first: number, _second?: number) => "a".localeCompare("b");
TLA.contract(put, ({ args }) => args.length === 2);`,
      true,
    ],
    [
      `export const put = (held: () => number) => "note" in new Proxy(held, {});
TLA.contract(put, ({ exit }) => exit.ok && !exit.value);`,
      true,
    ],
    [
      `const keep = () => 1;
export const put = (note: unknown) => {
  const mine = [1, 2];
  Object.assign(keep, { mine });
  mine.includes(1, note as never);
  return mine.length === 2;
};
TLA.contract(put, ({ exit }) => !exit.ok || exit.value);`,
      true,
    ],
    [
      `export const put = (run: (list: number[]) => void, note: unknown) => {
  const mine = [1, 2];
  run(mine);
  mine.includes(1, note as never);
  return mine.length === 2;
};
TLA.contract(put, ({ args, exit }) => {
  TLA.assumes(args[0], ({ exit }) => TLA.modifies(() => []) && exit.ok);
  return !exit.ok || exit.value;
});`,
      true,
    ],
  ])("proves no wrong claim about %s", (code, isRefused) => {
    const compileCode = () => compileSource(`import { TLA } from "tla";\n${code}\n`);
    if (isRefused) expect(compileCode).toThrow(TlaTypeScriptError);
    else expect(compileCode()).toContain("\nputContract ==\n  FALSE\n");
  });

  it.each([
    [
      'return JSON.stringify([1], null, size) === "[1]";',
      "args[0] > 0 || exit.value",
      "exit.value",
    ],
    ["return JSON.stringify([], null, size);", 'exit.value === "[]"', 'exit.value === ""'],
    [
      "return JSON.stringify([1], null, size).length;",
      "args[0] < 10 || exit.value === 15",
      "exit.value === 15",
    ],
  ])("proves JSON with an indent of any size: %s", async (body, right, wrong) => {
    const program = { parameter: "size: number", samples: [-1, 0, 1, 2, 3, 10, 11], body };
    expect(holdsInNode(program, right)).toBe(true);
    expect(await isProved(program, right)).toBe(true);
    expect(holdsInNode(program, wrong)).toBe(false);
    expect(await isProved(program, wrong)).toBe(false);
  });

  it("proves JSON with a boolean indent, which JavaScript ignores", async () => {
    const program = {
      parameter: "isOn: boolean",
      samples: [true, false],
      body: "return JSON.stringify([1], null, isOn as never) === '[1]';",
    };
    expect(holdsInNode(program, "exit.value")).toBe(true);
    expect(await isProved(program, "exit.value")).toBe(true);
    expect(await isProved(program, "!exit.value")).toBe(false);
  });

  it.each([
    ['typeof exit.value === "string"', "TRUE"],
    ["exit.value.length >= 0", "the_text_of_an_error_from_a_caller_N_length >= 0"],
    ['exit.value === "Error"', 'the_text_of_an_error_from_a_caller_N = "Error"'],
  ])("follows Error.prototype.toString of a caller's list: %s", (claim, formula) => {
    const source = compileSource(`import { TLA } from "tla";
export const put = (list: number[]): string => Error.prototype.toString.call(list);
TLA.contract(put, ({ exit }) => ${claim});
`);
    expect(source.replaceAll(/_\d+/g, "_N")).toMatch(
      new RegExp(`\nputContract[^\n]* ==\n  ${formula}\n`),
    );
  });

  it.each([
    ["JSON.stringify({ a: 1 }, null, text); return 1;", "exit.value === 1", "exit.value === 2"],
    ["return JSON.stringify([], null, text);", 'exit.value === "[]"', 'exit.value === ""'],
    ["return JSON.stringify([1], null, text) === '[1]';", "true", "exit.value"],
    [
      "Object.defineProperties({}, text as never); return 1;",
      "exit.ok === (args[0] === '')",
      "exit.ok",
    ],
    ["Object.assign('a', text); return 1;", "exit.ok === (args[0] === '')", "exit.ok"],
    ["Object.assign('', text); return 1;", "args[0] !== '' || exit.ok", "!exit.ok"],
  ])("proves a call with a text that may be empty: %s", async (body, right, wrong) => {
    const program = { parameter: "text: string", samples: ["", "a", "ab"], body };
    expect(holdsInNode(program, right)).toBe(true);
    expect(await isProved(program, right)).toBe(true);
    expect(holdsInNode(program, wrong)).toBe(false);
    expect(await isProved(program, wrong)).toBe(false);
  });
});
