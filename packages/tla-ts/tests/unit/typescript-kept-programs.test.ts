import diagnosticsChannel from "node:diagnostics_channel";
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

const isTrue = (source: string) => {
  try {
    return /Contract[^\n]* ==\n\s*TRUE\n/.test(
      compileSource(`import { TLA } from "tla";\n${source}`),
    );
  } catch (error) {
    if (error instanceof TlaTypeScriptError) return false;
    throw error;
  }
};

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

const isSourceProved = async (createSource: () => string) => {
  const found = (() => {
    try {
      return /\nputContract[^\n]* ==\n[\s\S]*?\n\nTHEOREM ([^\n]*)\n/.exec(createSource());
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

const isProved = (program: Program, claim: string) => isSourceProved(() => compile(program, claim));

const holdsInNode = (program: Program, claim: string) => {
  const put = Function(
    `${stripTypeScriptTypes(`function put(${program.parameter}) { ${program.body} }`)}; return put;`,
  )();
  const isHolding = Function("args", "exit", `return ${claim};`);
  return program.samples.every((sample) => {
    let exit: unknown;
    try {
      exit = { ok: true, value: put(sample) };
    } catch (error) {
      exit = { ok: false, error };
    }
    return isHolding([sample], exit);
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
    [
      "const held = new Intl.Segmenter('en').segment('abc').containing(_size); return held === undefined ? -1 : held.index;",
      "exit.value >= -1 && exit.value < 3",
      "exit.value === 0",
    ],
    [
      "const held = new Intl.Segmenter('en').segment('abc').containing(_size); return held === undefined ? -1 : held.index;",
      "args[0] !== 2 || exit.value === 2",
      "exit.value === 0",
    ],
    [
      "const held = new Intl.Segmenter('en').segment('abc').containing(_size); return held === undefined ? -1 : held.index;",
      "args[0] !== -1 || exit.value === -1",
      "args[0] !== 0 || exit.value === -1",
    ],
    [
      "return [1, 2].concat({ [Symbol.isConcatSpreadable]: true, length: _size } as never).length;",
      "!exit.ok || exit.value >= 0",
      "!exit.ok || exit.value === 2",
    ],
    [
      "[1, 2].concat({ [Symbol.isConcatSpreadable]: true, length: _size * 2 ** 60 } as never); return 1;",
      "!exit.ok || exit.value === 1",
      "exit.ok",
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

const LANGUAGE_RESULTS = [
  "...create(3).map((value: number, index: number) => [value, index])",
  "...create(4).filter((_value: number, index: number) => index % 2 === 1)",
  "...create(9).take(2)",
  "...create(9).take(1.7)",
  "...create(1).take(Infinity)",
  "...create(9).take({ valueOf: () => 1 })",
  "...create(3).drop(1)",
  "...create(1).drop(9)",
  "...create(1).drop(Infinity)",
  "(() => { const helper = create(2).flatMap(() => create(2)); helper.next(); return [helper.return(), helper.next()]; })()",
  "(Iterator.prototype as any).toArray.call('ab')",
  "(() => { const helper = create(2).flatMap(() => ({ next: () => ({ done: false, value: 1 }), return() { log.push('inner'); throw new RangeError('a'); } })); helper.next(); return helper.return(); })()",
  "(() => { const helper = create(1).flatMap(() => create(1)); return [...helper, helper.return(), helper.next()]; })()",
  "...create(2).flatMap((value: number) => [value, value])",
  "...create(2).flatMap(() => create(1))",
  "...create(2).flatMap(() => create(1)).take(1)",
  "...create(1).flatMap(() => ({ next: () => ({ done: true }) }))",
  "create(1).flatMap(() => 5).next()",
  "create(1).flatMap(() => 'ab').next()",
  "create(1).flatMap(() => ({})).next()",
  "create(3).map(5)",
  "create(3).filter()",
  "create(3).take(-1)",
  "create(3).take(NaN)",
  "create(3).take(Symbol('a'))",
  "create(3).take(1n)",
  "...create(3).take(-0.5)",
  "create(3).map(() => { throw new RangeError('a'); }).next()",
  "create(3).filter(() => { throw new RangeError('a'); }).next()",
  "create(3).flatMap(() => { throw new RangeError('a'); }).next()",
  "create(3).forEach(() => { throw new RangeError('a'); })",
  "create(3).reduce(() => { throw new RangeError('a'); }, 1)",
  "create(3).find(() => { throw new RangeError('a'); })",
  "create(3).forEach((value: number, index: number) => log.push(value, index))",
  "create(3).reduce((...all: unknown[]) => all)",
  "create(2).reduce((...all: unknown[]) => all, undefined)",
  "create(0).reduce(() => 1)",
  "create(0).reduce(() => 1, 7)",
  "create(3).some((value: number) => value === 1)",
  "create(2).some(() => 0)",
  "create(3).every((value: number) => value < 1)",
  "create(2).every(() => 1)",
  "create(3).find((_value: number, index: number) => index === 1)",
  "create(2).find(() => false)",
  "create(2)[Symbol.dispose]()",
  "create(2).map(() => 1)[Symbol.dispose]()",
  "...(() => { const values = create(3).map(() => 1); return [values.next(), values.return(), values.next(), values.return()]; })()",
  "...(() => { const values = create(3).flatMap(() => create(3)); return [values.next(), values.return(), values.next()]; })()",
  "...(() => { const values = create(3).map(() => { throw new RangeError('a'); }); try { values.next(); } catch {} return [values.next()]; })()",
  "(Iterator.prototype as any).map.call(5, () => 1)",
  "(Iterator.prototype as any).toArray.call('ab')",
  "(Object.getPrototypeOf([].values().map(() => 1)) as any).return.call({})",
  "[1, 2].values().map((value) => value + 1).next().value",
  "new Intl.Segmenter('en').segment('ab c').containing(3)",
  "new Intl.Segmenter('en').segment('ab c').containing(9)",
  "new Intl.Segmenter('en').segment('ab').containing()",
  "new Intl.Segmenter('en').segment('ab').containing.length",
  "new Intl.Segmenter('en').segment('ab').containing({ valueOf: () => 1 } as never)",
  "new Intl.Segmenter('en').segment('ab').containing((() => 1) as never)",
  "new Intl.Segmenter('en').segment('ab').containing(1n as never)",
  "(new Intl.Segmenter('en').segment('ab') as any).containing.call({}, 1)",
  "(() => { const pattern: any = /a/; pattern[Symbol.match] = false; return '/a/a'.replaceAll(pattern, 'b'); })()",
  "(() => { const pattern: any = /a/; pattern[Symbol.match] = false; return '/a/a'.replaceAll(pattern, () => 'b'); })()",
  "(() => { const pattern: any = /a/; pattern[Symbol.match] = false; return [...'aa'.matchAll(pattern)].length; })()",
  "(() => { const pattern: any = /a/; pattern[Symbol.replace] = (...all: unknown[]) => all; return 'a'.replace(pattern, 'b'); })()",
  "'null'.replace(null as any, 'b')",
  "'ab'.split(undefined as any, 0)",
  "[...'aba'.matchAll('a' as any)].length",
  "'a'.replaceAll({ [Symbol.replace]: (...all: unknown[]) => all } as any, 'b')",
  "'a'.replace({ [Symbol.replace]: 5 } as any, 'b')",
  "'a'.replace({ [Symbol.replace]: null, toString: () => 'a' } as any, 'b')",
  "'a'.split({ [Symbol.split]: (...all: unknown[]) => all } as any, 2)",
  "'a'.match({ [Symbol.match]: (...all: unknown[]) => all } as any)",
  "'a'.matchAll({ [Symbol.match]: false, [Symbol.matchAll]: (...all: unknown[]) => all } as any)",
  "'a'.search({ [Symbol.search]: (...all: unknown[]) => all.length } as any)",
  "(() => { const list: any = [1, 2]; list.length = [1]; return list; })()",
  "(() => { const list: any = [1, 2]; list.length = { valueOf: () => { log.push(1); return log.length; } }; return list; })()",
  "(() => { const list: any = [1, 2]; list.length = { valueOf: () => { log.push(1); return 1; } }; return list; })()",
  "(() => { const list: any = [1, 2]; list.length = {}; return list; })()",
  "(() => { const list: any = [1, 2]; list.length = { valueOf: () => Symbol('a') }; return list; })()",
  "(() => { const list: any = Object.freeze([1, 2]); return [Reflect.defineProperty(list, 'length', { value: { valueOf: () => log.push(1) } }), list]; })()",
  "(() => { const held: any = {}; return [held.__defineGetter__('a', () => 4), held.a, Object.keys(held), typeof held.__lookupGetter__('a'), typeof held.__lookupSetter__('a')]; })()",
  "(() => { const held: any = {}; held.__defineGetter__('a', () => 4); held.__defineSetter__('a', (value: unknown) => log.push(value)); held.a = 5; return held.a; })()",
  "({} as any).__defineGetter__({ toString: () => log.push(1) }, 5)",
  "(() => { const held: any = {}; held.__defineGetter__({ toString: () => 'key' }, () => 4); return Object.keys(held); })()",
  "(Object.freeze({}) as any).__defineSetter__('a', () => 1)",
  "(Object.create({ get a() { return 7; } }) as any).__lookupGetter__('a')()",
  "typeof (Object.create({ get a() { return 1; } }, { a: { value: 1 } }) as any).__lookupGetter__('a')",
  "[1].values().map((value) => value).toLocaleString()",
  "({ toString() { return [this === undefined, 7]; } } as any).toLocaleString()",
  "({ toString: 5 } as any).toLocaleString()",
  "typeof (dc as any).channel(5)",
  "Object.getOwnPropertyDescriptor(dc.channel('one'), 'name')",
  "dc.channel('one') === dc.channel('one')",
  "(dc.channel('one') as any).subscribe(5)",
  "(dc as any).channel('one').publish.length",
  "(() => { const channel = dc.channel('one'); const first = (...all: unknown[]) => log.push(all); channel.subscribe(first); channel.subscribe(first); const was = channel.hasSubscribers; channel.publish(1); const gone = [channel.unsubscribe(first), channel.unsubscribe(() => 1)]; channel.publish(2); return [was, ...gone, channel.unsubscribe(first), channel.unsubscribe(first), channel.hasSubscribers]; })()",
  "(() => { const channel: any = dc.channel('one'); return [channel.bindStore(5), channel.bindStore(5), channel.hasSubscribers, channel.unbindStore(6), channel.unbindStore(5), channel.unbindStore(5), channel.hasSubscribers]; })()",
  "(() => { const channel: any = dc.channel('one'); return channel.runStores(1, function (this: unknown, ...all: unknown[]) { return [this, all]; }, 7, 8, 9); })()",
  "(dc as any).tracingChannel(5)",
  "(dc as any).tracingChannel({ start: 5 })",
  "(() => { const tracing: any = dc.tracingChannel('one'); return [tracing.start === dc.channel('tracing:one:start'), tracing.end.name, tracing.asyncStart.name, tracing.asyncEnd.name, tracing.error.name, tracing.hasSubscribers]; })()",
  "(() => { const tracing: any = dc.tracingChannel('one'); const start = (...all: unknown[]) => log.push(all); const error = () => 1; tracing.subscribe({ start, error, end: 0 }); const was = [tracing.hasSubscribers, tracing.end.hasSubscribers]; tracing.start.publish(3); return [...was, tracing.unsubscribe({ start }), tracing.unsubscribe({ start, error }), tracing.unsubscribe({}), tracing.hasSubscribers]; })()",
  "(dc.tracingChannel('one') as any).subscribe()",
  "(dc.tracingChannel('one') as any).subscribe({ start: 5 })",
  "(dc.tracingChannel('one') as any).traceSync(function (this: unknown, ...all: unknown[]) { return [this, all]; }, {}, 7, 8, 9)",
  "(dc.tracingChannel('one') as any).traceSync(5)",
  "(dc.tracingChannel('one') as any).tracePromise(() => undefined)",
  "(dc.tracingChannel('one') as any).tracePromise(() => ({ get then() { return log.push(1); } })).then",
  "(dc.tracingChannel('one') as any).traceCallback(function (this: unknown, ...all: unknown[]) { return [this, all]; }, 0, {}, 7, 8, 9)",
  "[1, 2, 3, 4, 5].copyWithin(0, 3)",
  "[1, 2, 3, 4, 5].copyWithin(1, 0, 3)",
  "[1, 2, 3, 4, 5].copyWithin(-2, -4, -3)",
  "[1, 2, 3].copyWithin(2, 0)",
  "[1, , 3, 4].copyWithin(2, 0)",
  "[1, 2, 3].copyWithin(1, 2, 1)",
  "[1, 2, 3].copyWithin(9, 0)",
  "([1, 2, 3] as any).copyWithin()",
  "([1, 2, 3] as any).copyWithin({ valueOf: () => log.push(1) }, { valueOf: () => log.push(2) - 2 })",
  "Array.prototype.copyWithin.call({ length: 3, 2: 7 } as any, 0, 2)",
  "(Object.freeze([1, 2]) as any).copyWithin(0, 1)",
];

interface CallbackProgram {
  setup: string;
  work: string;
  result: string;
  right: string;
  wrong: string;
}

const CALLBACK_PROGRAMS: CallbackProgram[] = [
  {
    setup: "let n: any = 1; const bump = () => { n += size; };",
    work: "Array.isArray(bump);",
    result: "n",
    right: 'typeof value === "number"',
    wrong: "value >= 1",
  },
  {
    setup: "let n: any = 1; const bump = () => { n -= size; };",
    work: "Array.isArray(bump);",
    result: "n",
    right: 'typeof value === "number"',
    wrong: "value <= 1",
  },
  {
    setup: "let n: any = 1; const bump = () => { n = size + 1; };",
    work: "Array.isArray(bump);",
    result: "n",
    right: "value === 1 || value === size + 1",
    wrong: "value >= 1",
  },
  {
    setup: "let n: any = 1.5; const bump = () => { n++; };",
    work: "Array.isArray(bump);",
    result: "n",
    right: "value >= 1.5",
    wrong: "value <= 1.5",
  },
  {
    setup: "let step = 2; step = -2; let n: any = 1; const bump = () => { n += step; };",
    work: "Array.isArray(bump);",
    result: "n",
    right: 'typeof value === "number"',
    wrong: "value >= 1",
  },
  {
    setup: "const step: any = size; let n: any = 1; const bump = () => { n += step; };",
    work: "Array.isArray(bump);",
    result: "n",
    right: 'typeof value === "number"',
    wrong: "value >= 1",
  },
  {
    setup: "let n: any = 1; const bump = () => { ({ n = 2 } = { n: 3 }); };",
    work: "Array.isArray(bump);",
    result: "n",
    right: "value === 1 || value === 3",
    wrong: "value === 1 || value === 2",
  },
  {
    setup: "let n: any = 1; const bump = () => { ({ n = 2 } = { n: undefined } as any); };",
    work: "Array.isArray(bump);",
    result: "n",
    right: "value === 1 || value === 2",
    wrong: "value === 1",
  },
  {
    setup: "let n: any = 1; const bump = () => { ({ one: n = 2 } = { one: 3 }); };",
    work: "Array.isArray(bump);",
    result: "n",
    right: "value === 1 || value === 3",
    wrong: "value === 1 || value === 2",
  },
  {
    setup: "let other: any; let n: any = 1; const bump = () => { [other = (n = 2)] = [] as any; };",
    work: "Array.isArray(bump);",
    result: "n",
    right: "value === 1 || value === 2",
    wrong: "value === 1",
  },
  {
    setup: "let n: any = 1; const bump = () => { n = 2; };",
    work: "Array.isArray(bump);",
    result: "n",
    right: "value === 1 || value === 2",
    wrong: "value === 1",
  },
  {
    setup: "let n: any = 1; const bump = () => { n += 2; };",
    work: "Array.isArray(bump);",
    result: "n",
    right: "value >= 1",
    wrong: "value <= 3",
  },
  {
    setup: "let n: any = 1; const bump = () => { n--; };",
    work: "Array.isArray(bump);",
    result: "n",
    right: "value <= 1",
    wrong: "value >= 0",
  },
  {
    setup: "let n: any = 0; const bump = () => { n += 0.5; };",
    work: "Array.isArray(bump);",
    result: "n",
    right: "value >= 0",
    wrong: "value !== 0.5",
  },
  {
    setup: "let n: any = 0.5; const bump = () => { n++; };",
    work: "Array.isArray(bump);",
    result: "n",
    right: "value >= 0.5",
    wrong: "value < 1.5",
  },
  {
    setup: "let n: any = 1; const bump = () => { n += n; };",
    work: "Array.isArray(bump);",
    result: "n",
    right: "value >= 1",
    wrong: "value <= 4",
  },
  {
    setup: "let n: any = 1; const bump = () => { n = null; n ??= 3; };",
    work: "Array.isArray(bump);",
    result: "n",
    right: "value === 1 || value === 3",
    wrong: "value === 1 || value === null",
  },
  {
    setup: "let n: any = 1; const bump = () => { n &&= 0; n ||= 4; };",
    work: "Array.isArray(bump);",
    result: "n",
    right: "value === 1 || value === 4",
    wrong: "value === 1 || value === 0",
  },
  {
    setup: "let n: any = 1; const bump = () => { n = n === 1 ? 2 : 3; };",
    work: "Array.isArray(bump);",
    result: "n",
    right: "value === 1 || value === 2 || value === 3",
    wrong: "value === 1 || value === 2",
  },
  {
    setup: "let n: any = 1; const bump = () => { n = (n = 4, 5); };",
    work: "Array.isArray(bump);",
    result: "n",
    right: "value === 1 || value === 4 || value === 5",
    wrong: "value === 1 || value === 4",
  },
  {
    setup: "let n: any = 1; const bump = () => { n = n & 6; };",
    work: "Array.isArray(bump);",
    result: "typeof n",
    right: 'value === "number"',
    wrong: 'value === "string"',
  },
  {
    setup: 'let text: any = "a"; const bump = () => { text += "b"; };',
    work: "Array.isArray(bump);",
    result: "text.length",
    right: "value >= 0",
    wrong: "value === 1",
  },
  {
    setup: "let n: any = true; const bump = () => { n = !n; };",
    work: "Array.isArray(bump);",
    result: "n",
    right: "value === true || value === false",
    wrong: "value === true",
  },
  {
    setup: "let n: any = 1; const set = (to: any) => { n = to; }; const bump = () => set(5);",
    work: "Array.isArray(bump);",
    result: "n",
    right: "value === 1 || value === 5",
    wrong: "value === 1",
  },
  {
    setup: "let n: any = 1; const bump = (to = 5) => { n = to; };",
    work: "Array.isArray(() => bump());",
    result: "n",
    right: "value === 1 || value === 5",
    wrong: "value === 1",
  },
  {
    setup: "let n: any = 1; let m: any = 5; const bump = () => { n = m; };",
    work: "Array.isArray(bump); m = 7;",
    result: "n",
    right: "value === 1 || value === 5 || value === 7",
    wrong: "value === 1 || value === 7",
  },
  {
    setup:
      "let n: any = 1; let m: any = 5; const get = () => m; const bump = () => { n = get(); };",
    work: "Array.isArray(bump); m = 7;",
    result: "n",
    right: "value === 1 || value === 5 || value === 7",
    wrong: "value === 1 || value === 7",
  },
  {
    setup: "let n: any = 1; const box: any = { at: 5 }; const bump = () => { n = box.at; };",
    work: "Array.isArray(bump); box.at = 7;",
    result: "n",
    right: "value === 1 || value === 5 || value === 7",
    wrong: "value === 1 || value === 7",
  },
  {
    setup: "let n: any = 1; const make = () => class { [(n = 2)]() {} };",
    work: "Array.isArray(make);",
    result: "n",
    right: "value === 1 || value === 2",
    wrong: "value === 1",
  },
  {
    setup: "let n: any = 1; const make = () => { class Box { at = (n = 2); } new Box(); };",
    work: "Array.isArray(make);",
    result: "n",
    right: "value === 1 || value === 2",
    wrong: "value === 1",
  },
  {
    setup: "let n: any = 1; let m: any = 1; const bump = () => { n = 2; m = 2; };",
    work: "Array.isArray(bump);",
    result: "n + m",
    right: "value === 2 || value === 4",
    wrong: "value === 2",
  },
  {
    setup: "let n: any = 1; let m: any = 1; const bump = () => { n = m; m = 3; };",
    work: "Array.isArray(bump);",
    result: "n * 10 + m",
    right: "value === 11 || value === 13 || value === 33",
    wrong: "value === 11 || value === 33",
  },
  {
    setup:
      "let n: any = 1; let m: any = 1; const bump = () => { n = 2; m = 2; }; const drop = () => { m = 1; };",
    work: "Array.isArray([bump, drop]);",
    result: "n * 10 + m",
    right: "value === 11 || value === 21 || value === 22",
    wrong: "value === 11 || value === 22",
  },
  {
    setup: "let n: any = 1; const bump = () => { n = 2; m = 2; };",
    work: "try { Array.isArray(bump); } catch {} let m: any = 1; Array.isArray(0);",
    result: "n + m",
    right: "value >= 2",
    wrong: "value === 2 || value === 4",
  },
  {
    setup: "let n: any = 1;",
    work: "Math.max(1, n++);",
    result: "n",
    right: "value === 2",
    wrong: "value === 1",
  },
  {
    setup: "let n: any = 1; const bump = () => { n = 5; };",
    work: "Array.isArray((n = 2, [bump]));",
    result: "n",
    right: "value === 2 || value === 5",
    wrong: "value === 2",
  },
  {
    setup: "const own: any = { at: 1 };",
    work: "Math.max((own.at = 2), 1);",
    result: "own.at",
    right: "value === 2",
    wrong: "value === 1",
  },
  {
    setup: "let n: any = 1; const step: any = [2][0]; const bump = () => { n = step; };",
    work: "Array.isArray(bump);",
    result: "n",
    right: "value === 1 || value === 2",
    wrong: "value === 1",
  },
  {
    setup: "let n: any = 1; const bump = () => { n = 1n; n = n + 1; n = 3; };",
    work: "Array.isArray(bump);",
    result: "typeof n",
    right: 'value === "number" || value === "bigint"',
    wrong: 'value === "number"',
  },
  {
    setup:
      "let n: any = 1; const fail = () => { throw new Error(); }; const bump = () => { n = 4; n = fail(); };",
    work: "Array.isArray(bump);",
    result: "n",
    right: "value === 1 || value === 4 || value === undefined",
    wrong: "value === 1 || value === undefined",
  },
  {
    setup:
      "let n: any = 1; let m: any = 1; const make = () => ({ [(n = 7)]() { n = 2; m = 2; } });",
    work: "Array.isArray(make);",
    result: "n * 10 + m",
    right:
      "value === 11 || value === 71 || value === 21 || value === 22 || value === 12 || value === 72",
    wrong: "value === 11 || value === 22",
  },
  {
    setup:
      "let n: any = 1; let m: any = 1; const bump = () => { n = 2; m = 2; }; const drop = () => { if (n === 2) m = 1; };",
    work: "Array.isArray([bump, drop]);",
    result: "n * 10 + m",
    right: "value === 11 || value === 12 || value === 21 || value === 22",
    wrong: "value === 11 || value === 22",
  },
  {
    setup:
      "let n: any = 1; const bump = () => { n = 2; }; const never = (): void => { n = 9; never(); };",
    work: "Array.isArray(bump);",
    result: "n",
    right: "value === 1 || value === 2",
    wrong: "value === 1",
  },
  {
    setup: "let n: any = 1;",
    work: "for (const _part of Array.isArray(0) as any) n = 3;",
    result: "n",
    right: "value === 1 || value === 3",
    wrong: "value === 1",
  },
  {
    setup: "let n: any = 1; let m: any = 5; const bump = () => { n = m; };",
    work: "for (const _part of Array.isArray(0) as any) m = 6; Array.isArray(bump);",
    result: "n",
    right: "value === 1 || value === 5 || value === 6",
    wrong: "value === 1 || value === 5",
  },
  {
    setup: "let n: any = 3; const bump = () => { n -= 2; };",
    work: "Array.isArray(bump);",
    result: "n",
    right: "value <= 3",
    wrong: "value >= 0",
  },
  {
    setup: "let n: any = 0; let m: any = 0; const bump = () => { n += 0.25; m = 0.5; n += m; };",
    work: "Array.isArray(bump);",
    result: "n",
    right: "value >= 0",
    wrong: "value !== 0.75",
  },
  {
    setup: "let n: any = Infinity; const bump = () => { n -= 5; };",
    work: "Array.isArray(bump);",
    result: "n",
    right: "value === Infinity",
    wrong: "value === 5",
  },
  {
    setup: "let n: any = 1; const bump = () => { n = n - 1; n = n * 4; };",
    work: "Array.isArray(bump);",
    result: "n",
    right: "value <= 1",
    wrong: "value >= 0",
  },
  {
    setup: "const step: any = [3][0]; let n: any = step; const bump = () => { n++; };",
    work: "Array.isArray(bump);",
    result: "n",
    right: "value >= 3",
    wrong: "value <= 4",
  },
  {
    setup: "let n: any = 1n; const bump = () => { n = -n; n = n + 1; };",
    work: "Array.isArray(bump);",
    result: "n",
    right: "value === 1n || value === -1n",
    wrong: "value === 1n",
  },
  {
    setup: "let n: any = 1; const bump = () => { n++; }; const cut = () => { n = n & 6; };",
    work: "Array.isArray([bump, cut]);",
    result: "n",
    right: 'typeof value === "number"',
    wrong: "value >= 1",
  },
  {
    setup: "let n: any = 1;",
    work: "try { Math.max((n = 2), 1); } catch {}",
    result: "n",
    right: "value === 1 || value === 2",
    wrong: "value === 2",
  },
  {
    setup: "let n: any = size; const bump = () => { n++; }; const set = () => { n = -50; };",
    work: "Array.isArray([bump, set]);",
    result: "n",
    right: "value >= size || value >= -50",
    wrong: "value !== -50 || size === 0",
  },
  {
    setup: "let n: any = size; const bump = () => { n--; };",
    work: "Array.isArray(bump);",
    result: "n",
    right: "value <= size",
    wrong: "value === size",
  },
  {
    setup:
      "let n: any = 0.25; let m: any = 0.5; const bump = () => { n += 0.5; }; const drop = () => { m -= 0.5; };",
    work: "Array.isArray([bump, drop]);",
    result: "[n, m]",
    right: "value[0] >= 0.25",
    wrong: "value[0] >= value[1]",
  },
  {
    setup:
      "let n: any = 0.75; let m: any = 0.5; const bump = () => { n += 0.5; }; const drop = () => { m -= 0.5; };",
    work: "Array.isArray([bump, drop]);",
    result: "[n, m]",
    right: "value[0] > value[1]",
    wrong: "value[0] === 0.75",
  },
  {
    setup:
      "let n: any = 0.75; let m: any = 0.5; const bump = () => { n += 0.5; }; const drop = () => { m -= 0.5; };",
    work: "Array.isArray([bump, drop]);",
    result: "[n, m]",
    right: "value[1] < value[0]",
    wrong: "value[1] === 0.5",
  },
  {
    setup: "",
    work: "",
    result: "size / 3",
    right: 'typeof value === "number"',
    wrong: "size < 1 || value >= 0.33333333333333337",
  },
  {
    setup: "let n: any = size; let m: any = 0; const bump = () => { n = m; m++; };",
    work: "Array.isArray(bump);",
    result: "n",
    right: "value === size || value >= 0",
    wrong: "value >= 0",
  },
  {
    setup: "let n: any = size > 1; let m: any = 0; const bump = () => { n = m; m++; };",
    work: "Array.isArray(bump);",
    result: "n",
    right: "value === true || value === false || value >= 0",
    wrong: "value !== true",
  },
  {
    setup: "let n: any = size; const bump = () => { n++; };",
    work: "Array.isArray(bump);",
    result: "n",
    right: "value >= size",
    wrong: "value === size",
  },
  {
    setup: "let n: any = 0; const bump = () => { n += 3; }; const turn = () => { n = ~n; };",
    work: "Array.isArray([bump, turn]);",
    result: "n",
    right: 'typeof value === "number"',
    wrong: "value !== 5",
  },
  {
    setup:
      "let n: any = 1; const bump = () => { (function again(one: any) { n = one; if (one < 5) again(one + 3); })(2); };",
    work: "Array.isArray(bump);",
    result: "n",
    right: 'value !== "never"',
    wrong: "value !== 5",
  },
  {
    setup:
      "let n: any = 1; const go = function again(one: any) { n = one; if (one < 5) again(one + 3); }; const bump = () => { go(2); };",
    work: "Array.isArray(bump);",
    result: "n",
    right: 'value !== "never"',
    wrong: "value !== 5",
  },
  {
    setup: "let n: any = 1; const bump = () => { -n; n = 5; };",
    work: "Array.isArray(bump);",
    result: "n",
    right: "value === 1 || value === 5",
    wrong: "value === 1",
  },
  {
    setup: "let n: any = 1; const bump = () => { typeof n; n = 5; };",
    work: "Array.isArray(bump);",
    result: "n",
    right: "value === 1 || value === 5",
    wrong: "value === 1",
  },
  {
    setup:
      "let n: any = 1; const go = function (this: any, one: any) { n = one; }; const bump = () => { go(5); };",
    work: "Array.isArray(bump);",
    result: "n",
    right: "value === 1 || value === 5",
    wrong: "value === 1",
  },
  {
    setup:
      "let n: any = 1; const box: any = { held: 0, set(this: any) { this.held = 5; } }; const bump = () => { box.set``; n = box.held; };",
    work: "Array.isArray(bump);",
    result: "n",
    right: "value === 0 || value === 1 || value === 5",
    wrong: "value !== 5",
  },
  {
    setup:
      "let n: any = 1; const bump = () => { try { throw 2; } catch (error) { error = 5; n = error; } };",
    work: "Array.isArray(bump);",
    result: "n",
    right: 'value !== "never"',
    wrong: "value !== 5",
  },
  {
    setup:
      "let n: any = 5; let kept: any = 0; const keep = () => { kept = n; }; keep(); n = 7; const bump = () => { n = kept; };",
    work: "Array.isArray(bump);",
    result: "n",
    right: 'value !== "never"',
    wrong: "value !== 5",
  },
  {
    setup:
      "let n: any = 5; const box: any = { held: 0 }; const keep = () => { box.held = n; }; keep(); n = 7; const bump = () => { n = box.held; };",
    work: "Array.isArray(bump);",
    result: "n",
    right: 'value !== "never"',
    wrong: "value !== 5",
  },
  {
    setup:
      "let n: any = 5; let kept: any = 0; const keep = (one: any) => { kept = one; }; keep(n); n = 7; const bump = () => { n = kept; };",
    work: "Array.isArray(bump);",
    result: "n",
    right: 'value !== "never"',
    wrong: "value !== 5",
  },
  {
    setup: "let n: any = 5; const first = n; n = 7; const bump = () => { n = first; };",
    work: "Array.isArray(bump);",
    result: "n",
    right: "value === 5 || value === 7",
    wrong: "value === 7",
  },
  {
    setup: "let n: any = 1; const bump = () => { n = n + 1; };",
    work: "Array.isArray(bump);",
    result: "`n ${n}`",
    right: 'value !== "never"',
    wrong: 'value !== "n 3"',
  },
  {
    setup: "let n: any = 1; const bump = () => { n = n + 1; };",
    work: "Array.isArray(bump);",
    result: '"n " + n + "!"',
    right: 'value !== "n 1"',
    wrong: 'value !== "n 1!"',
  },
  {
    setup: "let n: any = 1; const bump = () => { n = n + 1; };",
    work: "Array.isArray(bump);",
    result: "`aba${n}aba`",
    right: 'value !== "aba"',
    wrong: 'value !== "aba2aba"',
  },
  {
    setup: "let n: any = 1; const bump = () => { n = n + 1; };",
    work: "Array.isArray(bump);",
    result: "`a${n}` === `b${n}`",
    right: "value === false",
    wrong: "value === true",
  },
  {
    setup: 'let n: any = ""; const bump = () => { n += "b"; };',
    work: "Array.isArray(bump);",
    result: "`a${n}b`",
    right: 'value !== "never"',
    wrong: 'value !== "ab"',
  },
  {
    setup: "let n: any = 1; const bump = () => { [n] = [null as any]; };",
    work: "Array.isArray(bump);",
    result: "n === null",
    right: 'value !== "never"',
    wrong: "value === false",
  },
  {
    setup: "let n: any = 1; const bump = () => { [n] = [0 as any]; };",
    work: "Array.isArray(bump);",
    result: "n ? 1 : 2",
    right: "value === 1 || value === 2",
    wrong: "value === 1",
  },
  {
    setup: "const box: any = { held: 0, other: 1 }; const bump = () => { box.held = 5; };",
    work: "Array.isArray(bump);",
    result: "box.held",
    right: "value === 0 || value === 5",
    wrong: "value === 0",
  },
  {
    setup: "const box: any = { held: 0, other: 1 }; const bump = () => { box.held = 5; };",
    work: "Array.isArray(bump);",
    result: 'box["held"]',
    right: "value === 0 || value === 5",
    wrong: "value === 0",
  },
  {
    setup: "const box: any = { held: 0, other: 1 }; const bump = () => { box.held = 5; };",
    work: "Array.isArray(bump);",
    result: "box.held === box.held",
    right: "value === true",
    wrong: "value === false",
  },
  {
    setup: "const box: any = { held: 0, other: 1 }; const bump = () => { box.held = 5; };",
    work: "Array.isArray(bump);",
    result: "box.other",
    right: "value === 1",
    wrong: "value !== 1",
  },
  {
    setup: "const box: any = { held: 0, other: 1 }; const bump = () => { box.held = 5; };",
    work: "Array.isArray(bump);",
    result: "(box.held > 1 ? box.held : 5)",
    right: "value === 5",
    wrong: "value === 0",
  },
  {
    setup: "const box: any = { held: 0, other: 1 }; const bump = () => { box.held = 5; };",
    work: "Array.isArray(bump); box.held = 7;",
    result: "box.held",
    right: "value === 7",
    wrong: "value === 5",
  },
  {
    setup: "const box: any = { held: 0, other: 1 }; const bump = () => { box.held = 5; };",
    work: "Array.isArray(bump); box.held = 7; Array.isArray(bump);",
    result: "box.held",
    right: "value !== 1",
    wrong: "value === 7",
  },
  {
    setup:
      "const box: any = { held: 0, side: 0 }; const bump = () => { box.side = box.held; box.held = 5; };",
    work: "Array.isArray(bump);",
    result: "box.side",
    right: "value === 0 || value === 5",
    wrong: "value === 0",
  },
  {
    setup:
      "const box: any = { held: 0, set(this: any) { this.held = 5; } }; const bump = () => { box.set(); };",
    work: "Array.isArray(bump);",
    result: "box.held",
    right: "value === 0 || value === 5",
    wrong: "value === 0",
  },
  {
    setup:
      "const box: any = { held: 0, set: function (this: any) { this.held = 5; } }; const bump = () => { box.set(); };",
    work: "Array.isArray(bump);",
    result: "box.held",
    right: "value === 0 || value === 5",
    wrong: "value === 0",
  },
  {
    setup:
      "const box: any = { held: 0, set() { [1].forEach(() => { this.held = 5; }); } }; const bump = () => { box.set(); };",
    work: "Array.isArray(bump);",
    result: "box.held",
    right: "value === 0 || value === 5",
    wrong: "value === 0",
  },
  {
    setup:
      "const box: any = { held: 0, go(this: any) { this.set(); }, set(this: any) { this.held = 5; } }; const bump = () => { box.go(); };",
    work: "Array.isArray(bump);",
    result: "box.held",
    right: "value === 0 || value === 5",
    wrong: "value === 0",
  },
];

const BOX = `const box: any = {
    held: 0,
    go() {},
    self(this: any) { return this; },
    set(this: any) { this.held = 5; },
    steal(this: any) { const same = this; same.held = 5; },
    fill(this: any, key: string) { this[key] = 5; },
    upper() { (super.held as any) = 5; },
    given(this: any, _value: any = (this.held = 5)) {},
    parts(this: any) { [this.held] = [5]; },
  };`;

const CALL_ORDERS = [[], [0], [0, 0], [0, 0, 0], [1], [0, 1], [1, 0], [0, 0, 1, 0, 0, 0, 0]];

const listResults = (
  program: Pick<CallbackProgram, "setup" | "work" | "result">,
  order: readonly number[],
  size: number,
) => {
  const run = (part: unknown) => {
    const parts = Array.isArray(part) ? part : [part];
    for (const index of order) {
      const item: unknown = parts[index];
      try {
        if (typeof item === "function") item();
      } catch {
        // HACK: the generated programs pass functions that throw any error
        continue;
      }
    }
    return [1];
  };
  const code = `function put() { "use strict"; ${program.setup} ${program.work} return ${program.result}; }`;
  const put = Function("Array", "Math", "size", `${stripTypeScriptTypes(code)}; return put();`);
  const refusing = {
    get max() {
      throw new Error("a getter of a caller");
    },
  };
  return [{ max: run }, refusing].flatMap((math): unknown[] => {
    try {
      return [put({ isArray: run }, math, size)];
    } catch {
      // HACK: a generated program that throws any error has no result to compare
      return [];
    }
  });
};

const isHolding = (claim: string, value: unknown, size: number): unknown =>
  Function("value", "size", `return ${claim};`)(value, size);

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
    "count = 0; [1, 2].includes(1, note as never); return count === 0;",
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
    ["String(held.note);", 'held: { kind: "a" | "b"; note: unknown }'],
    ["String(held);", 'held: { kind: "a" | "b" }'],
    ["held.run();", 'held: { kind: "a" | "b"; run: () => void }'],
    ["kept.push(1); held.toString();", 'held: { kind: "a" | "b" }'],
  ])(
    "refuses a claim that breaks when the code after a call of containing runs %s",
    async (rest, parameter) => {
      const program = {
        parameter,
        samples: [],
        body: `if (held.kind === "b") { new Intl.Segmenter("en").segment("ab").containing(0); ${rest} return 2; } return 1;`,
      };
      expect(await isProved(program, 'args[0].kind === "b" || exit.value === 1')).toBe(false);
    },
  );

  it("refuses a claim about a caller's object after a call that it can't follow", async () => {
    const isKept = (body: string) =>
      compileSource(`import { TLA } from "tla";
export const put = (held: { kind: "a" | "b" }): any => { ${body} return 1; };
TLA.contract(put, ({ args, pre }) => pre(() => args[0].kind) === args[0].kind);
`).includes("\nputContract ==\n  TRUE\n");
    expect(() => isKept('"a".localeCompare(held as never);')).toThrow(TlaTypeScriptError);
    expect(isKept('"a".localeCompare("b");')).toBe(true);
  });

  it.each([
    ["args.length <= 2", true],
    ["args.length >= 1", true],
    ["args[1] === undefined || args.length === 2", true],
    ["Reflect.ownKeys(args).length === 3", false],
    ["args[1] !== undefined || args.length === 1", false],
    ["args.length === 2", false],
    ["args.length === 1", false],
    ["1 in args", false],
    ["Object.keys(args).length === 2", false],
  ])("knows the arguments that a caller may leave out: %s", (claim, isRight) => {
    const compileBody = (body: string) =>
      compileSource(`import { TLA } from "tla";
export const put = (_first: number, _second?: number) => { ${body} };
TLA.contract(put, ({ args }) => ${claim});
`);
    const compileRefused = () => compileBody('"a".localeCompare("b");');
    if (isRight) {
      expect(compileBody("")).toContain("\nputContract ==\n  TRUE\n");
      expect(compileRefused()).toContain("\nputContract ==\n  TRUE\n");
    } else {
      expect(compileBody("")).not.toContain("\n  TRUE\n");
      expect(compileRefused).toThrow(TlaTypeScriptError);
    }
  });

  it("asks nothing about the number of arguments for one that a caller must give", () => {
    const source = compileSource(`import { TLA } from "tla";
export const put = (_first: number, _second?: number) => 1;
TLA.contract(put, ({ args }) => args[0] > 3);
`);
    expect(source).toContain("\n  _first > 3\n");
    expect(source).not.toContain("hasArgument");
  });

  it.each(["_second?: number", "..._more: number[]"])(
    "counts an argument that must be given and can be undefined, before %s",
    (parameter) => {
      const source = compileSource(`import { TLA } from "tla";
export const put = (_first: number | undefined, ${parameter}) => 1;
TLA.contract(put, ({ args }) => args.length >= 1);
`);
      expect(source).toContain("\nputContract ==\n  TRUE\n");
    },
  );

  it("refuses a claim about any number of arguments after a call that it can't follow", () => {
    const compileBody = (body: string) =>
      compileSource(`import { TLA } from "tla";
export const put = (kind: string, ..._more: number[]) => { ${body} };
TLA.contract(put, ({ args }) => args[0] === "b" || args.length <= 2);
`);
    expect(() => compileBody('if (kind === "b") "a".localeCompare("b");')).toThrow(
      TlaTypeScriptError,
    );
  });

  it.each([true, false])(
    "knows a channel that grows with every call, by a store: %s",
    (isStore) => {
      const compileBody = (body: string) =>
        compileSource(`import * as dc from "node:diagnostics_channel";
import { TLA } from "tla";
export const put = () => {
  const channel = dc.channel("one");
  channel.${isStore ? "bindStore" : "subscribe"}((() => 1) as never);
  ${body}
};
TLA.contract(put, ({ exit }) => exit.ok && exit.value === 1);
`);
      expect(compileBody("return channel.hasSubscribers ? 1 : 2;")).toContain(
        "\nputContract ==\n  TRUE\n",
      );
      const compileRun = () => compileBody("channel.runStores(1, () => 1); return 1;");
      if (isStore) expect(compileRun).toThrow(TlaTypeScriptError);
      else expect(compileRun()).toContain("\nputContract ==\n  TRUE\n");
    },
  );

  it.each([
    "channel.subscribe(fail); channel.publish(1);",
    "channel.bindStore(1); channel.runStores(1, () => 1);",
    "channel.subscribe(give); channel.withStoreScope(1);",
    "(dc as any).channel(given);",
    "(dc as any).tracingChannel({ start: given });",
    "(dc as any).tracingChannel(held);",
    "(dc as any).tracingChannel({ start: held });",
    "channel.publish.call(held, 1);",
  ])("refuses what it can't follow of a channel: %s", (body) => {
    expect(() =>
      compileSource(`import * as dc from "node:diagnostics_channel";
import { TLA } from "tla";
export const put = (given: unknown, held: { note: number }) => {
  const give = () => 1;
  const fail = () => { throw new Error("a"); };
  const channel: any = dc.channel("one");
  const tracing: any = dc.tracingChannel("one");
  try { ${body} } catch { return 1; } finally {
    for (const added of [give, fail]) channel.unsubscribe(added);
    channel.unbindStore(1);
    tracing.unsubscribe({ end: give });
  }
  return 2;
};
TLA.contract(put, ({ exit }) => exit.value === 1 || exit.value === 2);
`),
    ).toThrow(TlaTypeScriptError);
  });

  it("refuses to end an iterator that an earlier call may have ended", () => {
    expect(() =>
      compileSource(`import { TLA } from "tla";
let ends = 0;
const held: any = {
  next: () => ({ done: false, value: 1 }),
  return: () => { ends++; return {}; },
  __proto__: Iterator.prototype,
};
const helper = held.map((value: number) => value);
export const put = () => { helper.return(); return ends; };
TLA.contract(put, ({ pre, exit }) => exit.value === pre(() => ends));
`),
    ).toThrow(TlaTypeScriptError);
  });

  it.each(LANGUAGE_RESULTS)("gives what Node gives for %s", (expression) => {
    const body = `const log: unknown[] = [];
const create = (most: number): any => ({
  count: 0,
  next() { log.push("next"); return { done: this.count >= most, value: this.count++ }; },
  return() { log.push("return"); return {}; },
  __proto__: Iterator.prototype,
});
let made: unknown;
try { made = [${expression}]; } catch (error: any) { made = error.name; }
return JSON.stringify([made, log]);`;
    const result: unknown = Function(
      "dc",
      `${stripTypeScriptTypes(`function put() { ${body} }`)}; return put();`,
    )(diagnosticsChannel);
    const compileClaim = (value: unknown) =>
      compileSource(`import * as dc from "node:diagnostics_channel";
import { TLA } from "tla";
export const put = () => { ${body} };
TLA.contract(put, ({ exit }) => exit.ok && exit.value === ${JSON.stringify(value)});
`);
    expect(compileClaim(result)).toContain("\nputContract ==\n  TRUE\n");
    expect(compileClaim("another result")).toContain("\nputContract ==\n  FALSE\n");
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
      `export const put = (_first: number, _second?: number) => "a".localeCompare("ä");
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

  it("doesn't know what froze a caller's object", () => {
    const code = `export const put = (list: { n: number }, note: unknown) => {
  const was = Object.isFrozen(list);
  [1, 2].includes(1, note as never);
  return Object.isFrozen(list) === was;
};
TLA.contract(put, ({ exit }) => !exit.ok || exit.value);`;
    const compiled = compileSource(`import { TLA } from "tla";\n${code}\n`);
    expect(compiled).not.toContain("\nputContract ==\n  TRUE\n");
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
    ['!exit.ok || typeof exit.value === "string"', "TRUE"],
    [
      "!exit.ok || exit.value.length >= 0",
      String.raw`~isChosen \\/ the_text_of_an_error_from_a_caller_N_length >= 0`,
    ],
    [
      '!exit.ok || exit.value === "Error"',
      String.raw`~isChosen \\/ the_text_of_an_error_from_a_caller_N = "Error"`,
    ],
    ['typeof exit.value === "string"', "isChosen"],
  ])("follows Error.prototype.toString of a caller's list: %s", (claim, formula) => {
    const source = compileSource(`import { TLA } from "tla";
export const put = (list: number[]): string => Error.prototype.toString.call(list);
TLA.contract(put, ({ exit }) => ${claim});
`);
    expect(source.replaceAll(/_\d+/g, "_N")).toMatch(
      new RegExp(`\nputContract[^\n]* ==\n  ${formula}\n`),
    );
  });

  it.each(["{ name: string }", "{ message: string }"])(
    "runs the accessor that Error.prototype.toString reads on a caller's %s",
    (type) => {
      const isProvable = (body: string, claim: string) =>
        isTrue(`export const put = (given: ${type}): any => { ${body} };
TLA.contract(put, ({ exit }) => !exit.ok || ${claim});
`);
      const count =
        "let count = 0; Object.assign(given, { run: () => { count = 1; } }); Error.prototype.toString.call(given); return count;";
      expect(isProvable(count, "exit.value < 2")).toBe(true);
      expect(isProvable(count, "exit.value === 0")).toBe(false);
      const text = "return Error.prototype.toString.call(given);";
      expect(isProvable(text, 'typeof exit.value === "string"')).toBe(true);
    },
  );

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

  describe("a weak map or a weak set", () => {
    const compileWeak = (body: string) =>
      compileSource(`import { TLA } from "tla";
const key = {};
const other = {};
const box = { size: 0 };
const held = new WeakMap<object, unknown>([[other, box]]);
const own = { set: new WeakSet([other]) };
export const put = () => { ${body} };
TLA.contract(put, ({ exit }) => exit.ok && TLA.unchanged(() => [held, own]));
`);

    it.each([
      "held.set(key, 1); held.delete(key);",
      "held.set(other, 2); held.set(other, box);",
      "held.delete(other); held.set(other, box);",
      "own.set.add(key); own.set.delete(key);",
      "const set = own.set; own.set = new WeakSet(); own.set = set;",
    ])("is unchanged after code that undoes its change: %s", (body) => {
      expect(compileWeak(body)).toMatch(/\nputContract[^\n]* ==\n {2}TRUE\n/);
    });

    it.each([
      "held.set(key, 1);",
      "held.delete(other);",
      "held.set(other, 2);",
      "held.set(other, { size: 0 });",
      "held.set(key, 1); held.delete(key); held.set(other, 1);",
      "held.set(other, box); box.size = 1 - box.size;",
      "own.set.add(key);",
      "own.set.delete(other);",
      "held.set(key, 1); held.delete(key); [1].forEach(() => { Reflect.apply(held.set, held, [key, 2]); });",
    ])("is not taken for unchanged after code that changes it: %s", (body) => {
      expect(() => compileWeak(body)).toThrow("TLA.eq of a value that JavaScript can't read");
    });
  });

  it.each([
    "if (size > 3) throw new RangeError('big'); return size + 1;",
    "count = 3; return size;",
  ])(
    "lists the values of a parameter in the order of its type after code that says: %s",
    (body) => {
      const source = compileSource(`import { TLA } from "tla";
let count = 0;
const grow = (size: number) => { ${body} };
export const go = (value: 1 | 2 | 3 | 4) => { if (count < 2) count = grow(value); };
TLA.contract(go, ({ args: [value], exit }) => exit.ok || value === 4);
`);
      expect(source).toContain("\\E value \\in {1, 2, 3, 4}");
    },
  );

  describe("Object as a function", () => {
    it.each([
      "Object(value)",
      "new Object(value)",
      "(Object as any)(value)",
      "Reflect.apply(Object, null, [value])",
      "Reflect.construct(Object, [value])",
      "Object.call(null, value)",
      "Object.apply(null, [value])",
    ])("gives back an object that the caller passes: %s", (call) => {
      const createSame = (result: number) => `
export const put = (value: object): number => (${call} === value ? 1 : 2);
TLA.contract(put, ({ exit }) => exit.ok && exit.value === ${result});
`;
      expect(isTrue(createSame(1))).toBe(true);
      expect(isTrue(createSame(2))).toBe(false);
    });

    it.each(["Object(Math).max = () => 0;", "Object(held).max = () => 0;"])(
      "doesn't hide a write into one of JavaScript's own objects: %s",
      (write) => {
        const source = `
const held: any = Math;
export const put = (value: object) => { ${write} };
export const top = (): number => Math.max(2, 1);
TLA.contract(top, ({ exit }) => exit.ok && exit.value === 2);
`;
        expect(isTrue(source)).toBe(false);
        expect(isTrue(source.replace(write, "Object(value);"))).toBe(true);
      },
    );
  });

  it.each([
    ["TLA.eq(exit.value[0], exit.value[1])", "[one, two]"],
    ["exit.value === 1", "new Set([one, two]).size"],
    ["exit.value === true", "[one].includes(two)"],
  ])("tells two objects that it can't follow apart: %s of %s", (claim, result) => {
    const createPair = (second: string) => `
export const put = (): any => {
  const one = new Number(1);
  const two = ${second};
  return ${result};
};
TLA.contract(put, ({ exit }) => !exit.ok || ${claim});
`;
    expect(isTrue(createPair("new Number(2)"))).toBe(false);
    expect(isTrue(createPair("one"))).toBe(true);
  });

  const PAIR = "[number, number]";

  const createHelper = (helper: string, body: string) =>
    `const help = ${helper};
TLA.contract(help, ({ exit }) => exit.ok && TLA.modifies(() => []));
export const put = ${body}`;

  it.each([
    [
      "a write to one of two arguments",
      `export const put = (left: ${PAIR}, right: ${PAIR}): any => { const before = right[0]; left[0] = before + 1; return right[0] === before; };`,
      `export const put = (left: ${PAIR}, right: ${PAIR}): any => { const before = right[1]; left[0] = before + 1; return right[1] === before; };`,
    ],
    [
      "a comparison of two arguments",
      `export const put = (left: ${PAIR}, right: ${PAIR}): any => left !== right;`,
      `export const put = (left: ${PAIR}, right: [number]): any => (left as unknown) !== right;`,
    ],
    [
      "a set of one of two arguments",
      `export const put = (left: ${PAIR}, right: ${PAIR}): any => new Set<unknown>([left]).has(right) === false;`,
      `export const put = (left: ${PAIR}, right: ${PAIR}): any => new Set<unknown>([left, right]).size <= 2;`,
    ],
    [
      "a tuple in an argument",
      `export const put = (box: { item: ${PAIR} }, right: ${PAIR}): any => { const before = right[0]; box.item[0] = before + 1; return right[0] === before; };`,
      `export const put = (box: { item: ${PAIR} }, right: ${PAIR}): any => { const before = right[0]; box.item = [before + 1, 0]; return right[0] === before; };`,
    ],
    [
      "a write to an object with any key that may be a tuple",
      `export const put = (pair: ${PAIR}, bag: { [key: string]: any }): any => { const before = pair[0]; bag[0] = before + 1; return pair[0] === before; };`,
      `export const put = (pair: ${PAIR}, bag: { [key: string]: any }): any => { const before = pair[0]; bag[0] = before + 1; return pair[0] === before || pair[0] === before + 1; };`,
    ],
    [
      "a write to a tuple that may be a list",
      `export const put = (list: number[], pair: ${PAIR}): any => { const before = list[0]; pair[0] = 7; return list[0] === before; };`,
      `export const put = (list: number[], pair: ${PAIR}): any => { list.push(1); pair[0] = 7; return pair[0] === 7; };`,
    ],
    [
      "a write to a pair that may lack its second element and may be a list",
      `export const put = (list: number[], pair: [number, number?]): any => { const size = list.length; pair[1] = 7; return list.length === size; };`,
      `export const put = (list: number[], pair: [number, number?]): any => { const size = list.length; pair[1] = 7; return list.length === size || list.length === 2; };`,
    ],
    [
      "the length of a list that may be a pair without its second element",
      `export const put = (pair: [number, number?], list: number[]): any => { pair[0] = 7; return list === (pair as unknown) ? list.length === 2 : true; };`,
      `export const put = (pair: [number, number?], list: number[]): any => { pair[0] = 7; return list === (pair as unknown) ? list.length <= 2 : true; };`,
    ],
    [
      "a write to a pair in an object that may be the next argument",
      `export const put = (box: { item: [number, number?] }, list: number[]): any => { const before = list[0]; box.item[0] = 7; return list[0] === before; };`,
      `export const put = (box: { item: [number, number?] }, list: number[]): any => { const before = list[0]; box.item[0] = 7; return list[0] === before || list[0] === 7; };`,
    ],
    [
      "a write to a pair in an object that may hold it as a list",
      `export const put = (box: { item: number[] }, other: { item: [number, number?] }): any => { const before = box.item[0]; other.item[0] = 7; return box.item[0] === before; };`,
      `export const put = (box: { item: number[] }, other: { item: [number, number?] }): any => { const before = box.item[0]; other.item[0] = 7; return box.item[0] === before || box.item[0] === 7; };`,
    ],
    [
      "the length of two tuples that may be one",
      `export const put = (left: [number, number?, number?], right: [number, number?]): any => { left[0] = 9; return right.length < 2; };`,
      `export const put = (left: [number, number?, number?], right: [number, number?]): any => { left[0] = 9; return right.length <= 2; };`,
    ],
    [
      "a tuple that a proved function returns",
      createHelper(
        `(item: ${PAIR}): ${PAIR} => item`,
        `(size: number): any => { const own: ${PAIR} = [1, 2]; help(own)[0] = 5; return own[0] === 1; };`,
      ),
      createHelper(
        `(item: ${PAIR}): ${PAIR} => item`,
        `(size: number): any => { const own: ${PAIR} = [1, 2]; help(own)[0] = 5; return own[1] === 2; };`,
      ),
    ],
    [
      "a list in what a proved function returns",
      createHelper(
        "(item: number[]): { at: number[] } => ({ at: item })",
        "(size: number): any => { const own = [1]; help(own).at.push(5); return own.length === 1; };",
      ),
      createHelper(
        "(item: number[]): { at: number[] } => ({ at: item })",
        "(size: number): any => { const own = [1]; help(own); return own.length === 1; };",
      ),
    ],
  ])("follows %s", async (_name, wrong, right) => {
    const createClaim = (body: string) => () =>
      compileSource(`import { TLA } from "tla";
${body}
TLA.contract(put, ({ exit }) => exit.ok && exit.value === true);
`);
    expect(await isSourceProved(createClaim(right))).toBe(true);
    expect(await isSourceProved(createClaim(wrong))).toBe(false);
  });

  it.each(["5 in list", '"b" in list', '"map" in list === false'])(
    "knows that a tuple lacks a key: %s",
    async (found) => {
      const createClaim = (isFound: boolean) => () =>
        compileSource(`import { TLA } from "tla";
export const put = (list: ${PAIR}): any => ${found};
TLA.contract(put, ({ exit }) => exit.ok && exit.value === ${isFound});
`);
      expect(await isSourceProved(createClaim(false))).toBe(true);
      expect(await isSourceProved(createClaim(true))).toBe(false);
    },
  );

  it.each([
    ["its length", "[number, number?]", "list.length === 2", "list.length <= 2"],
    [
      "whether its second element is there",
      "[number, number?]",
      "1 in list",
      "1 in list === (list.length === 2)",
    ],
    ["a middle length", "[number, number?, number?]", "list.length !== 2", "list.length >= 1"],
    [
      "its elements",
      "[number, number?]",
      "[...list].length === 2",
      "[...list].length === list.length",
    ],
  ])("reads %s from a tuple with optional elements", async (_name, type, wrong, right) => {
    const createClaim = (claim: string) => () =>
      compileSource(`import { TLA } from "tla";
export const put = (list: ${type}): any => ${claim};
TLA.contract(put, ({ exit }) => exit.ok && exit.value === true);
`);
    expect(await isSourceProved(createClaim(right))).toBe(true);
    expect(await isSourceProved(createClaim(wrong))).toBe(false);
  });

  it("proves a chain of calls that return tuples", async () => {
    const isSumProved = (sum: string) =>
      isSourceProved(() =>
        compileSource(`import { TLA } from "tla";
const add = (left: ${PAIR}, right: ${PAIR}): ${PAIR} => [left[0] + right[0], left[1] + right[1]];
TLA.contract(add, ({ args, exit }) => exit.ok && exit.value[0] === args[0][0] + args[1][0] && TLA.modifies(() => []));
export const put = (size: number): any => add(add([1, 2], [0, 1]), add([1, 0], [1, 1]))[0];
TLA.contract(put, ({ exit }) => exit.ok && exit.value === ${sum});
`),
      );
    expect(await isSumProved("3")).toBe(true);
    expect(await isSumProved("4")).toBe(false);
  });

  it.each(CALLBACK_PROGRAMS)(
    "knows what a callback may have set: $setup $work $result",
    async (program) => {
      const isAlwaysHolding = (claim: string) =>
        [-3, 0, 1, 4].every((size) =>
          CALL_ORDERS.every((order) =>
            listResults(program, order, size).every((value) => isHolding(claim, value, size)),
          ),
        );
      expect(isAlwaysHolding(program.right)).toBe(true);
      expect(isAlwaysHolding(program.wrong)).toBe(false);
      const createClaim = (claim: string) => () =>
        compileSource(`import { TLA } from "tla";
export const put = (given: any, size: number): any => {
  ${program.setup}
  "a" in given;
  ${program.work}
  return ${program.result};
};
TLA.contract(put, ({ args, exit }) => !exit.ok || ${claim.replaceAll("value", "exit.value").replaceAll("size", "args[1]")});
`);
      expect(await isSourceProved(createClaim(program.right))).toBe(true);
      expect(await isSourceProved(createClaim(program.wrong))).toBe(false);
    },
  );

  it.each([
    "`${kept}`",
    '"a" + kept',
    "-kept",
    "kept * 2",
    "kept < 2",
    "kept == 2",
    "String(kept)",
    "Number(kept)",
    "[...kept]",
    "({} as any)[kept]",
  ])("knows that a value from a caller's code may not convert: %s", async (work) => {
    const createClaim = (claim: string) => () =>
      compileSource(`import { TLA } from "tla";
export const put = (given: any): any => {
  let kept: any = 1;
  try { kept = given(); } catch {}
  ${work};
  return 1;
};
TLA.contract(put, ({ exit }) => ${claim});
`);
    expect(await isSourceProved(createClaim("!exit.ok || exit.value === 1"))).toBe(true);
    expect(await isSourceProved(createClaim("exit.ok"))).toBe(false);
  });

  it.each([
    "const same = box; const bump = () => { same.held = 5; };",
    "const all = [box]; const bump = () => { all[0].held = 5; };",
    "const bump = () => { box.self().held = 5; };",
    "const bump = () => { box.valueOf().held = 5; };",
    "const bump = () => { box.steal(); };",
    'const bump = () => { box.fill("held"); };',
    "box.go = function (this: any) { this.held = 5; }; const bump = () => { box.go(); };",
    "const bump = () => { box.upper(); };",
    "const bump = () => { box.given(); };",
    "const bump = () => { box.parts(); };",
    "const bump = () => { delete box.held; };",
    "const bump = () => { box.__proto__ = null; box.held = 5; };",
    "const other: any = { held: 0, go: box.set }; const bump = () => { other.go(); box.held = other.held; };",
  ])("knows that code can set a field of an object in another way: %s", async (setup) => {
    const program = { setup: `${BOX} ${setup}`, work: "Array.isArray(bump);", result: "box.held" };
    const isHeld = CALL_ORDERS.every((order) =>
      listResults(program, order, 1).every((value) => value === 0),
    );
    expect(isHeld).toBe(false);
    const createSource = () =>
      compileSource(`import { TLA } from "tla";
export const put = (given: any): any => {
  ${program.setup}
  "a" in given;
  ${program.work}
  return ${program.result};
};
TLA.contract(put, ({ exit }) => !exit.ok || exit.value === 0);
`);
    expect(await isSourceProved(createSource)).toBe(false);
  });

  describe("an export that the prover skips and that sets a static field of another class", () => {
    const createClasses = (key: string, field: string, code: string, others = "", above = "") => `
import { TLA } from "tla";
${above}
class Tool { static ${key} = 0; }
class Other ${above && "extends Base"} { ${field} static raise() { ${code}; } }
${others}
export const raiseLater = async () => { Other.raise(); };
export const isSmall = TLA.forall((step: 0 | 1) => Tool["count"] + step < 2);
`;
    const field = 'static "count" = 0;';
    const ASSUMPTION = "raiseLater changes nothing that the laws and the contracts read";

    it.each(['"count"', '["count"]'])("keeps a law that doesn't read it: %s", (key) => {
      expect(
        compileSource(createClasses(key, `static ${key} = 0;`, 'Other["count"] = 5')),
      ).toContain("isSmall");
    });

    it.each([
      [field, 'Tool["count"] = 5', ""],
      [field, 'Other["count"] = 5; Tool["count"] = Other["count"]', ""],
      [field, 'Tool["count"] = (Other["count"] += 5)', ""],
      ['static set "count"(value: number) { Tool["count"] = value; }', 'Other["count"] = 5', ""],
      [
        'static "count": any = { set at(value: number) { Tool["count"] = value; } };',
        'Other["count"].at = 5',
        "",
      ],
      [
        `${field} static give() { return this["count"]; }`,
        'Other["count"] = 5',
        'export const copy = () => { Tool["count"] = Other.give(); };',
      ],
      [
        field,
        'Other["count"] = 5',
        'export const copy = () => { Tool["count"] = Other["count"]; };',
      ],
      [
        field,
        'Other["count"] = 5',
        'const Same = Other; export const copy = () => { Tool["count"] = Same["count"]; };',
      ],
      [
        field,
        'Other["count"] = 5',
        'class Sub extends Other {} export const copy = () => { Tool["count"] = Sub["count"]; };',
      ],
      [
        field,
        'Other["count"] = 5',
        'export const copy = () => { Tool["count"] = (new Other() as any).constructor["count"]; };',
      ],
      [
        field,
        'Other["count"] = 5',
        'export const copy = () => { Tool["count"] = (Other as any).prototype.constructor["count"]; };',
      ],
      [
        field,
        'Other["count"] = 5',
        'export const copy = () => { Tool["count"] = Other["give"](); };',
        'class Base { static give(): any { return this["count"]; } static count: any; }',
      ],
      [
        `${field} give() {}`,
        'Other["count"] = 5',
        'export const copy = () => { Tool["count"] = (Other as any)["give"](); };',
        'class Base { static give(): any { return this["count"]; } static count: any; }',
      ],
      [
        `${field} static #hidden = 1;`,
        'Other["count"] = 5',
        'const Same = Other; export const copy = () => { Tool["count"] = Same["count"]; };',
      ],
    ])("prints what it assumes for a law: %s %s %s %s", (held, code, others, above = "") => {
      const spec = compileSymbolicProofSpec({
        source: desugar(createClasses('"count"', held, code, others, above), "/spec.ts", "prove"),
        fileName: "/spec.ts",
      });
      expect(spec.source).toContain("isSmall");
      expect(spec.assumptions).toContain(ASSUMPTION);
    });

    it("prints what it assumes for a class of another file under another name", () => {
      const spec = compileSymbolicProofSpec({
        source: desugar(
          `import { TLA } from "tla";
import Same from "./other.ts";
class Tool { static "count" = 0; }
export const raiseLater = async () => { Same.raise(); };
export const copy = () => { Tool["count"] = Same["count"]; };
export const isSmall = TLA.forall((step: 0 | 1) => Tool["count"] + step < 2);
`,
          "spec.ts",
          "prove",
        ),
        fileName: "/spec.ts",
        files: new Map([
          [
            "/other.ts",
            'export default class Other { static "count" = 0; static raise() { Other["count"] = 5; } }',
          ],
        ]),
      });
      expect(spec.source).toContain("isSmall");
      expect(spec.assumptions).toContain(ASSUMPTION);
    });
  });
});

describe("the numbers that a claimed variable can hold", () => {
  const readDomain = (body: string, start = "0", claim = "exit.value >= 0") =>
    /held \\in (.+)/.exec(
      compileSymbolicProofSpec({
        source: desugar(
          `import { TLA } from "tla";
let held: number = ${start};
let more: number = 0;
export const lower = (): void => { more--; };
export const put = (given: number): void => { ${body} };
export const peek = (): number => held;
TLA.contract(peek, ({ exit }) => exit.ok && ${claim});
`,
          "/spec.ts",
          "prove",
        ),
        fileName: "/spec.ts",
      }).source,
    )?.[1];

  it.each([
    ["held = 1;", "0", "{0, 1}"],
    ["held = 1;", "5", "{5, 1}"],
    ["held = given > 0 ? 3 : -4;", "0", "{0, 3, -4}"],
    ["held = given > 0 ? 1e21 : -0;", "0", "{0, 1000000000000000000000}"],
    ["held++;", "0", "Nat"],
    ["held += 2;", "3", "Nat"],
    ["if (given > 0) held += 2; else held = 0;", "0", "Nat"],
    ["held += 2; held--;", "0", "Nat"],
  ])("are known after %s from %s", (body, start, domain) => {
    expect(readDomain(body, start)).toBe(domain);
  });

  it.each([
    ["held--;", "0"],
    ["held++;", "-1"],
    ["held = given;", "0"],
    ["held += given;", "0"],
    ["held = held * 2;", "1"],
    ["if (given > 0) held = -1; else held++;", "0"],
    ["held++; held -= 2;", "0"],
    ["held = more + 1;", "0"],
  ])("are any after %s from %s", (body, start) => {
    expect(readDomain(body, start)).toBe("Int");
  });

  it("stay any when no claim reads the variable", () => {
    expect(readDomain("held++;", "0", "1 > 0")).toBe("Int");
  });

  it.each([
    "1 > 0);\nTLA.assume(() => held >= 0",
    "1 > 0);\nexport const isKept = TLA.forall(() => held >= 0",
  ])("stay any when only this reads the variable: %s", (claim) => {
    expect(readDomain("held++;", "0", claim)).toBe("Int");
  });
});

describe("values that grow in code that the prover skips", () => {
  const isGrowing = (start: string, step: string, claim: string) =>
    isTrue(`export const put = (given: any, size: number): any => {
  let count: any = ${start};
  given.run = () => { ${step}; };
  "n" in given;
  return count;
};
TLA.contract(put, ({ exit }) => !exit.ok || ${claim});
`);

  it.each([
    ["0n", "count++", "0n"],
    ["0n", "count += 2n", "0n"],
    ["3n", "count *= 2n", "0n"],
    ["0n", "count -= -1n", "0n"],
    ["0n", "count = count * count + 1n", "0n"],
    ["0", 'count += "1"', "0"],
    ['""', 'count += "1"', "0"],
    ["0", 'count = "1" + count', "0"],
  ])("stay at least 0 from %s after %s", (start, step, zero) => {
    expect(isGrowing(start, step, `exit.value >= ${zero}`)).toBe(true);
    expect(isGrowing(start, step, `${zero} <= exit.value`)).toBe(true);
    expect(isGrowing(start, step, `!(exit.value < ${zero})`)).toBe(true);
    expect(isGrowing(start, step, "exit.value > -1")).toBe(true);
    expect(isGrowing(start, step, `exit.value < ${zero}`)).toBe(false);
    expect(isGrowing(start, step, `exit.value > ${zero}`)).toBe(false);
    expect(isGrowing(start, step, `exit.value <= ${zero}`)).toBe(false);
    expect(isGrowing(start, step, "exit.value >= 1")).toBe(false);
  });

  it.each([
    ["0n", "count--"],
    ["0n", "count -= 1n"],
    ["-1n", "count++"],
    ["0n", "count += BigInt(size)"],
    ["0n", "count = 1n - count * 2n"],
    ["1n", "count = -count"],
    ["0n", "count += 1n; given.stop = () => { count = -9n; }"],
    ["0n", "count++; if (size > 1) count = -1n"],
    ["0n", "count = -1n; count += 2n; count += 4n; count += 8n"],
  ])("can be less than 0 from %s after %s", (start, step) => {
    expect(isGrowing(start, step, "exit.value >= 0n")).toBe(false);
  });

  it.each([
    ["1n", "-1n", "count += first"],
    ["1n", "-1n", "count = first + count"],
    ["1n", "-1n", "count *= first; count += 1n"],
    ["-1n", "8n", "count -= first"],
    ["1n", "-9n", "count += 1n; if (size > 1) count = first"],
    ['"1"', '"-"', "count += first"],
    ['"1"', '"-"', "count = first + count"],
    ["1", "-1", 'count = "" + count + first'],
  ])("can be less than 0 once %s has become %s, after %s", (start, last, step) => {
    const isBig = start.endsWith("n");
    const grow = (isBig ? ["1n", "3n", "9n", "27n"] : ['"1"', '"23"', '"4567"', '"89012345"'])
      .map((added) => `count += ${added};`)
      .join(" ");
    const code = `export const put = (given: any, size: number): any => {
  let count: any = ${isBig ? "0n" : '"0"'};
  let first: any = ${start};
  let second: any = ${start};
  let third: any = ${start};
  let fourth: any = ${start};
  let fifth: any = ${start};
  given.run = () => {
    ${grow}
    ${step};
    first = second;
    second = third;
    third = fourth;
    fourth = fifth;
    fifth = ${last};
  };
  "n" in given;
  return count;
};
TLA.contract(put, ({ exit }) => !exit.ok || exit.value >= `;
    expect(isTrue(`${code}${isBig ? "0n" : "0"});\n`)).toBe(false);
    expect(isTrue(`${code.replaceAll(last, start)}${isBig ? "0n" : "0"});\n`)).toBe(true);
  });

  it.each([
    ["0", 'count += "-"'],
    ["0", 'count = "-" + count'],
    ["-1", 'count += "1"'],
    ["0", 'count += "a"'],
  ])("aren't texts of digits from %s after %s", (start, step) => {
    expect(isGrowing(start, step, "exit.value >= 0")).toBe(false);
  });

  it("are told apart in two functions", () => {
    const code = (["++", "--"] as const).map(
      (step) => `export const put${step === "++" ? "Up" : "Down"} = (given: any): any => {
  let count: any = 0n;
  given.run = () => { count${step}; };
  "n" in given;
  return count;
};
TLA.contract(put${step === "++" ? "Up" : "Down"}, ({ exit }) => !exit.ok || exit.value >= 0n);
`,
    );
    const source = `import { TLA } from "tla";\n`;
    expect(() => compileSource(source + code[0])).not.toThrow();
    expect(() => compileSource(source + code.join(""))).toThrow(/whose type says nothing/);
  });
});

describe("a number format with options that the prover doesn't know", () => {
  const readFormat = (options: string, body: string, claim: string) =>
    /\nputContract[^\n]* ==\n {2}(.+)\n/.exec(
      compileSource(`import { TLA } from "tla";
export const put = (given: number): any => {
  let count: any = 0;
  const made = new Intl.NumberFormat("en", ${options});
  ${body}
};
TLA.contract(put, ({ exit }) => !exit.ok || ${claim});
`).replaceAll(/_\d+/g, "_N"),
    )?.[1];
  const PLAIN = "{ minimumFractionDigits: given }";

  it.each([PLAIN, `Object.create(${PLAIN})`])("gives a text that isn't empty for %s", (options) => {
    const body = "return made.format(1);";
    expect(readFormat(options, body, "exit.value.length > 0")).toBe(
      String.raw`isChosen \/ a_formatted_number_N_length + 1 > 0`,
    );
    expect(readFormat(options, body, 'typeof exit.value === "string"')).toBe("TRUE");
    expect(readFormat(options, body, 'exit.value === "1"')).toBe(
      String.raw`isChosen \/ a_formatted_number_N = "1"`,
    );
  });

  it("gives a text of its own each time", () => {
    expect(readFormat(PLAIN, "return made.format(1) === made.format(2);", "exit.value")).toBe(
      String.raw`isChosen \/ a_formatted_number_N = a_formatted_number_N`,
    );
  });

  it("leaves other formats alone", () => {
    const body = 'return new Intl.NumberFormat("en").format(1);';
    expect(readFormat(PLAIN, body, 'exit.value === "1"')).toBe("TRUE");
  });

  it("may throw as the program makes it", () => {
    expect(readFormat(PLAIN, "return 1;", "exit.value === 1")).toBe("TRUE");
    expect(
      isTrue(`export const put = (given: number): any => new Intl.NumberFormat("en", ${PLAIN});
TLA.contract(put, ({ exit }) => exit.ok);
`),
    ).toBe(false);
  });

  it("throws for a symbol", () => {
    const body = 'try { made.format(Symbol("a") as any); } catch { return 2; } return 1;';
    expect(readFormat(PLAIN, body, "exit.value === 2")).toBe("TRUE");
    expect(readFormat(PLAIN, body, "exit.value === 1")).not.toBe("TRUE");
  });

  it.each([
    [PLAIN, "return made.formatToParts(1).length;", "exit.value === 1"],
    [PLAIN, "return typeof made.formatToParts(1);", 'exit.value === "string"'],
    [PLAIN, "return made.resolvedOptions().minimumFractionDigits;", "exit.value === 0"],
    [
      `{ get currency(): any { count++; return undefined; }, get style(): any { count *= 2; return "decimal"; }, minimumFractionDigits: given }`,
      "return count;",
      "exit.value === 2",
    ],
  ])("is refused or unknown with %s and %s", (options, body, claim) => {
    expect(
      isTrue(`export const put = (given: number): any => {
  let count: any = 0;
  const made = new Intl.NumberFormat("en", ${options});
  ${body}
};
TLA.contract(put, ({ exit }) => !exit.ok || ${claim});
`),
    ).toBe(false);
  });

  it.each([
    ["a caller's options", "given"],
    ["an object over a caller's options", "Object.create(given)"],
    [
      "a proxy",
      `new Proxy(plain, { getPrototypeOf(held: any) { count = 1; return Reflect.getPrototypeOf(held); }, get(held: any, key: any) { count = 1; return Reflect.get(held, key); } })`,
    ],
  ])("runs the code of %s", (_title, options) => {
    const isProvable = (claim: string) =>
      isTrue(`export const put = (given: { minimumFractionDigits: number }, box: { run: any }): any => {
  let count: any = 0;
  const plain: any = { minimumFractionDigits: given.minimumFractionDigits };
  box.run = () => { count = 1; };
  new Intl.NumberFormat("en", ${options} as any);
  return count;
};
TLA.contract(put, ({ exit }) => !exit.ok || ${claim});
`);
    expect(isProvable("exit.value < 2")).toBe(true);
    expect(isProvable("exit.value === 0")).toBe(false);
  });
});
