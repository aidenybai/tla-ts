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

const UNREAD = '"a".localeCompare("b");';

describe("contracts beside an object that moves into a place the prover has lost", () => {
  const createMoving = (lose: string, store: string, write: string, read: string) => `
class Box { inner: any; constructor(inner: any) { this.inner = inner; } bump() { this.inner.count = 6; } }
const first: any = { count: 5 };
const spare: any = { count: 5, inner: { count: 5 } };
const held = { count: 5 };
let total = 5;
let place: any = first;
const holder: any = { place: first };
export const lose = () => { ${lose} };
export const store = () => { ${store} };
export const write = () => { ${write} };
export const read = () => ${read};
TLA.contract(read, ({ exit }) => exit.ok && exit.value === 5);
`;

  it.each([
    ["place = spare;", "place.count = 6;", "spare.count"],
    ["place = spare;", "Object.assign(place, { count: 6 });", "spare.count"],
    ["place = spare;", "delete place.count;", "spare.count"],
    ["place = spare;", "if (place.inner) place.inner.count = 6;", "spare.inner.count"],
    ["place = { one: { two: spare } };", "if (place.one) place.one.two.count = 6;", "spare.count"],
    ["place = [spare];", "if (place[0]) place[0].count = 6;", "spare.count"],
    ["place = new Map([[1, spare]]);", "if (place.get) place.get(1).count = 6;", "spare.count"],
    ["place = new Box(spare);", "place.bump?.();", "spare.count"],
    ["place = () => { spare.count = 6; };", "if (place.call) place();", "spare.count"],
    ["place = () => { total = 6; };", "if (place.call) place();", "total"],
    ["place = (one: any) => { one.count = 6; };", "if (place.call) place(spare);", "spare.count"],
    ["place = { bump() { spare.count = 6; } };", "place.bump?.();", "spare.count"],
    ["place = { hit(one: any) { one.count = 6; } };", "place.hit?.(spare);", "spare.count"],
    ["place = [(one: any) => { one.count = 6; }];", "place[0]?.(spare);", "spare.count"],
    [
      "place = { set one(count: number) { spare.count = count; } };",
      "place.one = 6;",
      "spare.count",
    ],
    ["place = spare; throw new Error('late');", "place.count = 6;", "spare.count"],
  ])("refuse one after %s and %s", (store, write, read) => {
    for (const lose of [`place = ${UNREAD}`, "place = { next: place };"]) {
      expect(isProved(createMoving(lose, store, write, read))).toBe(false);
      expect(isProved(createMoving(lose, store, write, "held.count"))).toBe(true);
    }
    const [lose, ...inField] = [`place = ${UNREAD}`, store, write].map((code) =>
      code.replaceAll("place", "holder.place"),
    );
    expect(isProved(createMoving(lose, inField[0], inField[1], read))).toBe(false);
    expect(isProved(createMoving(lose, inField[0], inField[1], "held.count"))).toBe(true);
  });

  it("keep an object that no code writes through the place", () => {
    const lose = `place = ${UNREAD}`;
    expect(isProved(createMoving(lose, "place = spare;", "total = 5;", "spare.count"))).toBe(true);
  });
});

describe("contracts beside an object that one action writes and another replaces", () => {
  const createReplaced = (write: string, swap: string, read: string) => `
const held = { count: 5 };
const spare = { count: 5 };
let list = [{ count: 5 }, { count: 5 }];
let box: any = held;
const holder: any = { box: held, spare: { count: 5 } };
export const write = () => { ${write} };
export const swap = () => { ${swap} };
export const listen = () => { ${UNREAD} };
export const read = () => ${read};
TLA.contract(read, ({ exit }) => exit.ok && exit.value === 5);
`;

  it.each([
    ["for (const one of list) one.count = 6;", "list = [spare, spare]; list.fill(list[0]);"],
    ["list[0].count = 6;", "list = [spare, { count: 5 }];"],
  ])("tell the object that %s reaches after %s", (write, swap) => {
    expect(isProved(createReplaced(write, swap, "held.count"))).toBe(true);
    expect(isProved(createReplaced(write, swap, "spare.count"))).toBe(false);
  });

  it.each(["box.count = 6;", "holder.box.count = 6;"])(
    "refuse the object that %s reaches through another variable",
    (write) => {
      const swap = "holder.box = holder.spare; box = holder.box;";
      expect(isProved(createReplaced(write, swap, "holder.spare.count"))).toBe(false);
      expect(isProved(createReplaced(write, swap, "spare.count"))).toBe(true);
    },
  );
});

describe("contracts beside a list that an action makes longer", () => {
  const createList = (add: string, read: string, claim: string) => `
const held = { count: 5 };
const spare = { count: 5 };
const kept: (() => void)[] = [];
export const add = () => { ${add} };
export const run = () => { for (const one of kept) one(); };
export const listen = () => { ${UNREAD} };
export const read = () => ${read};
TLA.contract(read, ({ exit }) => exit.ok && exit.value ${claim});
`;
  const PUSH = "kept.push(() => { spare.count = 6; });";

  it("follow one that never ends", () => {
    const add = `try { ${UNREAD} ${PUSH} } catch {}`;
    expect(isProved(createList(add, "held.count", "=== 5"))).toBe(true);
    expect(isProved(createList(add, "spare.count", "=== 5"))).toBe(false);
    expect(isProved(createList(add, "kept.length", "< 9"))).toBe(false);
  });

  it.each([
    `if (kept.length < 12) ${PUSH}`,
    `if (kept.length === 12) return; ${PUSH}`,
    `${PUSH} if (kept.length > 12) kept.shift();`,
    `${PUSH} kept.splice(12);`,
    `${PUSH} kept.length = Math.min(kept.length, 12);`,
    `${PUSH} kept["length"] = Math.min(kept.length, 12);`,
  ])("count one that ends: %s", (add) => {
    expect(isProved(createList(add, "kept.length", "<= 12"))).toBe(true);
    expect(isProved(createList(add, "kept.length", "< 12"))).toBe(false);
  });

  it("follow one that a callback pushes to", () => {
    const add = `try { ${UNREAD} [1].forEach(() => { kept.push(() => { spare.count = 6; }); }); } catch {}`;
    expect(isProved(createList(add, "held.count", "=== 5"))).toBe(true);
    expect(isProved(createList(add, "spare.count", "=== 5"))).toBe(false);
  });

  it.each([
    `[1].forEach(() => { if (kept.length < 12) ${PUSH} });`,
    "[1].forEach(() => { if (kept.at(11) === undefined) kept.push(() => {}); });",
  ])("count one that a callback stops: %s", (add) => {
    expect(isProved(createList(add, "kept.length", "<= 12"))).toBe(true);
    expect(isProved(createList(add, "kept.length", "< 12"))).toBe(false);
  });
});

describe("contracts beside a built-in that another export hands over", () => {
  const createHanded = (body: string, claim: string) => `
class Tool { run() { return 0; } rest() { return 1; } }
const timers: any = process.getBuiltinModule("timers");
const events: any = process.getBuiltinModule("events");
const hooks: any = process.getBuiltinModule("async_hooks");
const util: any = process.getBuiltinModule("util");
const streams: any = process.getBuiltinModule("stream");
export const arm = () => { ${body} };
export const put = (): number => ${claim};
TLA.contract(put, ({ exit }) => !exit.ok || exit.value === 0);
`;

  it.each([
    ["KEY = () => 7;", true],
    ["size = ((this as any).KEY = () => 7);", false],
    ["constructor() { super(); (this as any).KEY = () => 7; }", false],
  ])(
    "follow what a class writes into the object that its parent returns: %s",
    (member, isRight) => {
      const create = (key: string) =>
        createHanded(
          `const Back: any = function () { return Math; }; class Kind extends Back { ${member.replace("KEY", key)} } new Kind(); structuredClone(1);`,
          "Math.abs(0)",
        );
      expect(isProved(create("abs"))).toBe(false);
      expect(isProved(create("cbrt"))).toBe(isRight);
    },
  );

  it.each([
    ["timers.setTimeout(CHANGE, 0, OBJECT);", "given.KEY = () => 7;"],
    ["setImmediate(CHANGE, OBJECT);", "Reflect.set(given, 'KEY', () => 7);"],
    ["process.nextTick(CHANGE, OBJECT);", "const name: string = 'KEY'; given[name] = () => 7;"],
    ["Promise.resolve(OBJECT).then(CHANGE);", "Object.assign(given, { KEY() { return 7; } });"],
    ["Promise.reject(OBJECT).catch(CHANGE);", "given.KEY = () => 7;"],
    ["(CHANGE)(OBJECT);", "Object.assign(given, { KEY: () => 7, extra: 1 });"],
    [
      "const bus = new events.EventEmitter(); bus.on('x', CHANGE); bus.emit('x', OBJECT);",
      "given.KEY = () => 7;",
    ],
    ["new hooks.AsyncResource('x').runInAsyncScope(CHANGE, 1, OBJECT);", "given.KEY = () => 7;"],
    [
      "(CHANGE)(new hooks.AsyncLocalStorage({ defaultValue: OBJECT }).getStore());",
      "given.KEY = () => 7;",
    ],
    [
      "process.getBuiltinModule('perf_hooks').performance.timerify(CHANGE)(OBJECT);",
      "given.KEY = () => 7;",
    ],
    [
      "process.getBuiltinModule('fs').stat('/', () => { (CHANGE)(OBJECT); });",
      "given.KEY = () => 7;",
    ],
    [
      "util.callbackify(async () => OBJECT)((_: any, one: any) => { (CHANGE)(one); });",
      "given.KEY = () => 7;",
    ],
    [
      "util.inspect({ [util.inspect.custom]: () => { (CHANGE)(OBJECT); return 1; } });",
      "given.KEY = () => 7;",
    ],
    [
      "new streams.Writable({ objectMode: true, write: CHANGE }).write(OBJECT);",
      "given.KEY = () => 7;",
    ],
    [
      "const stop = new AbortController(); stop.abort(OBJECT); (CHANGE)(stop.signal.reason);",
      "given.KEY = () => 7;",
    ],
    ["(CHANGE)(new WeakRef(OBJECT as any).deref());", "given.KEY = () => 7;"],
    [
      "class Kind extends events.EventEmitter { kept: any = OBJECT; } (CHANGE)((new Kind() as any).kept);",
      "given.KEY = () => 7;",
    ],
  ])("follow the one field that a callback changes: %s %s", (call, change) => {
    for (const [object, other, read, claim] of [
      ["Math", "cbrt", "abs", "Math.abs(0)"],
      ["Tool.prototype", "rest", "run", "new Tool().run()"],
    ]) {
      const create = (key: string) =>
        createHanded(
          call
            .replace("CHANGE", `(given: any) => { ${change.replace("KEY", key)} }`)
            .replace("OBJECT", object),
          claim,
        );
      expect(isProved(create(other))).toBe(true);
      expect(isProved(create(read))).toBe(false);
    }
  });

  it.each([
    "Promise.resolve(Math).then((given: any) => Object.assign(given, timers));",
    "Promise.resolve(Math).then((given: any) => Object.assign(given, { ...timers }));",
    "Promise.resolve(Math).then((given: any) => Object.assign(given, { [timers.name]: 1 }));",
  ])("forget every field of one after %s", (body) => {
    expect(isProved(createHanded(body, "Math.abs(0)"))).toBe(false);
  });

  it("forget the field that a function of Node adds to one", () => {
    const body = `
  const util: any = process.getBuiltinModule("util");
  setTimeout((given: any) => util.inherits(given, Tool), 0, Math);
`;
    expect(isProved(createHanded(body, '"super_" in Math ? 1 : 0'))).toBe(false);
  });
});

describe("contracts beside skipped code that reaches a typed array", () => {
  const LISTEN = `process.getBuiltinModule("diagnostics_channel").channel("d").subscribe(() => {});`;
  const createTyped = (arrays: string, write: string) => `
${arrays}
export const put = (_size: number) => { ${LISTEN} ${write} };
export const read = () => held[0];
TLA.contract(read, ({ exit }) => exit.ok && exit.value === 0);
`;

  it.each([
    "Buffer.from((spare as any).buffer).fill(9);",
    'process.getBuiltinModule("crypto").randomFillSync(spare);',
    "new DataView((spare as any).buffer).setInt8(0, 9);",
  ])("tell its memory from another's after %s", (write) => {
    const apart = "const held = new Uint8Array(8); const spare = new Uint8Array(8);";
    expect(isProved(createTyped(apart, write))).toBe(true);
    for (const shared of [
      "const held = new Uint8Array(8); const spare = held;",
      "const held = new Uint8Array(8); const spare = held.subarray(0, 4);",
      "const spare = new Uint8Array(8); const held = spare.subarray(0, 4);",
      "const all = new Uint8Array(8); const spare = all.subarray(0, 4); const held = all.subarray(0, 6);",
    ]) {
      expect(isProved(createTyped(shared, write))).toBe(false);
    }
  });
});

describe("contracts beside a function that the host runs later", () => {
  const createLater = (setup: string, run: string, moved: string) => `
const held = { count: 5 };
const spare = { count: 5 };
const other = { count: 5 };
export const put = () => {
  let place = spare;
  ${setup}
  const timers: any = process.getBuiltinModule("timers");
  timers.setTimeout(${run}, 0);
  place = ${moved};
};
export const read = () => held.count;
TLA.contract(read, ({ exit }) => exit.ok && exit.value === 5);
`;

  it.each([
    ["", "() => { place.count = 6; }"],
    ["const later = () => { place.count = 6; };", "later"],
    ["const later = () => { place.count = 6; };", "() => later()"],
    ["const write = () => { place.count = 6; }; const later = () => write();", "() => later()"],
    ["const own = { run() { place.count = 6; } };", "own.run"],
    ["const make = () => () => { place.count = 6; };", "make()"],
  ])("refuse the object that a variable holds by then: %s %s", (setup, run) => {
    expect(isProved(createLater(setup, run, "held"))).toBe(false);
    expect(isProved(createLater(setup, run, "other"))).toBe(true);
  });

  it("keep one that only a later statement puts in the variable", () => {
    const write = "const write = () => { place.count = 6; };";
    expect(isProved(createLater(write, "() => {}, write()", "held"))).toBe(true);
    expect(isProved(createLater("place = held;", "() => {}, place.count = 6", "other"))).toBe(
      false,
    );
  });

  it.each(["call", "apply"])("run a function called through %s at once", (method) => {
    const write = "const write = function () { place.count = 6; };";
    expect(isProved(createLater(write, `() => {}, write.${method}(1)`, "held"))).toBe(true);
    expect(isProved(createLater(write, `() => write.${method}(1)`, "held"))).toBe(false);
  });

  it.each([
    "const write: any = () => 1; write.call = () => { place.count = 6; };",
    "const write: any = () => 1; Object.setPrototypeOf(write, { call() { place.count = 6; } });",
    "class Base { static call() { place.count = 6; } } class write extends Base {}",
    "const write: any = () => 1; (Function.prototype as any).call = () => { place.count = 6; };",
  ])("refuse the object that an own call method writes: %s", (setup) => {
    const run = "() => {}, write.call(1)";
    expect(isProved(createLater(`${setup} place = held;`, run, "other"))).toBe(false);
  });
});

describe("contracts beside a function that goes on after a pause", () => {
  const createPausing = (body: string, stored: string) => `
const held = { count: 5 };
const spare = { count: 5 };
const other = { count: 5 };
export const put = (): void => { ${body.replace("STORED", stored)} };
export const read = (): number => held.count;
TLA.contract(read, ({ exit }) => exit.ok && exit.value === 5);
`;
  const WRITE = "const write = async () => { await null; place.count = 6; };";

  it.each([
    `let place = spare; ${WRITE} write(); place = STORED;`,
    `let place = spare; ${WRITE} write(); for (const one of [STORED]) place = one;`,
    `let place = spare; ${WRITE} const go = () => { write(); }; go(); place = STORED;`,
    "let place = spare; void (async () => { await null; place.count = 6; })(); place = STORED;",
    "let place = spare; const set = () => { place.count = 6; }; const write = async () => { await null; set(); }; write(); place = STORED;",
    "const box = { place: spare }; const write = async (one: any) => { await null; one.place.count = 6; }; write(box); box.place = STORED;",
    "const list = [spare]; const write = async () => { await null; list[0].count = 6; }; write(); list[0] = STORED;",
    "let place = spare; const make = function* (): any { yield; place.count = 6; }; const run = make(); run.next(); place = STORED; run.next();",
    "let place = spare; const make = async function* () { yield; place.count = 6; }; const run = make(); void run.next(); void run.next(); place = STORED;",
  ])("refuse the object that it writes then: %s", (body) => {
    expect(isProved(createPausing(body, "held"))).toBe(false);
    expect(isProved(createPausing(body, "other"))).toBe(true);
  });
});

describe("contracts beside a function that comes from code the prover can't follow", () => {
  const createMade = (body: string, stored: string) => `
interface Box { count: number; other: number }
const held: Box = { count: 5, other: 5 };
const spare: Box = { count: 5, other: 5 };
const other: Box = { count: 5, other: 5 };
export const put = (left: string, right: string): void => { ${body.replace("STORED", stored)} };
export const read = (): number => held.count;
TLA.contract(read, ({ exit }) => exit.ok && exit.value === 5);
`;
  const EITHER = "left.localeCompare(right) < 0";

  it.each([
    `const set = ${EITHER} ? (one: Box) => { one.count = 6; } : (one: Box) => { one.count = 7; }; set(STORED);`,
    `let place = spare; const set = ${EITHER} ? () => { place.count = 6; } : () => {}; place = STORED; set();`,
    `const box = { place: spare }; const set = ${EITHER} ? () => { box.place.count = 6; } : () => {}; box.place = STORED; set();`,
    `let place = spare; const made: any = (left.localeCompare(right), { get size() { place.count = 6; return 1; } }); place = STORED; ({ ...made });`,
    `let place = spare; const made: any = (left.localeCompare(right), { get size() { place.count = 6; return 1; } }); place = STORED; Object.assign({}, made);`,
  ])("refuse the object that it gets later: %s", (body) => {
    expect(isProved(createMade(body, "held"))).toBe(false);
    expect(isProved(createMade(body, "other"))).toBe(true);
  });

  it("keep a field that the function handed to the host doesn't write", () => {
    const createHeard = (field: string) =>
      createMade(
        `try { process.getBuiltinModule("diagnostics_channel").channel("d").subscribe(() => {}); new EventEmitter().on("a", () => { held.${field} = 1; }); } catch {}`,
        "",
      ).replace("\n", '\nimport { EventEmitter } from "node:events";\n');
    expect(isProved(createHeard("other"))).toBe(true);
    expect(isProved(createHeard("count"))).toBe(false);
  });
});

describe("contracts beside a channel that a function uses only after another ran", () => {
  const createChannel = (use: string, written: string) => `
const channels: any = process.getBuiltinModule("diagnostics_channel");
let isReady = false;
let isOn = false;
let count = 5;
let other = 5;
export const use = () => { if (isOn) ${use} };
export const listen = () => { channels.channel("d").subscribe(() => { ${written} = 6; }); };
export const start = () => { if (isReady) isOn = true; };
export const prepare = () => { isReady = true; };
export const read = () => count;
TLA.contract(read, ({ exit }) => exit.ok && exit.value === 5);
`;

  it.each([
    'channels.channel("d").publish(1);',
    'channels.channel("d").runStores(1, () => {});',
    'if (channels.channel("d").hasSubscribers) count = 6;',
  ])("follow the listeners that it has by then: %s", (use) => {
    expect(isProved(createChannel(use, "count"))).toBe(false);
  });

  it("keep what no listener writes", () => {
    expect(isProved(createChannel('channels.channel("d").publish(1);', "other"))).toBe(true);
  });
});

describe("contracts beside an object that a wider type hides in a number's place", () => {
  const createHidden = (setup: string, store: string, stored: string) => `
const held = { _eventsCount: 5 };
const spare = { _eventsCount: 5 };
class Base { a: number | object = 1; keep(one: object) { this.a = one; } }
class Box { a = 1; }
interface Wide { a: unknown }
${setup}
export const put = () => {
  const box = new Box();
  const one: object = ${stored};
  ${store}
  const count = box.a;
  (process.getBuiltinModule("events").EventEmitter as any).call(count);
};
export const read = () => held._eventsCount;
TLA.contract(read, ({ exit }) => exit.ok && exit.value === 5);
`;

  it.each([
    ["", "const wide: Wide = box; wide.a = one;"],
    ["", "(box as { a?: {} }).a = one;"],
    ["", "const wide: any = box; wide.a = one;"],
    ["", "const wide: any = box; [wide.a] = [one];"],
    ["", "const wide: any = box; const key: string = 'a'; wide[key] = one;"],
    ["", "const wide: {} = box; (wide as Wide).a = one;"],
    ["", "const wide: { inner: Wide } = { inner: box }; wide.inner.a = one;"],
    ["", "const all = [box]; const wide: Wide[] = all; wide[0].a = one;"],
    [
      "",
      "const all = [box]; const wide: Iterable<Wide> = all; for (const each of wide) each.a = one;",
    ],
    ["", "const all = [box]; let wide: Wide = { a: 1 }; for (wide of all) wide.a = one;"],
    [
      "",
      "const all = new Map([[1, box]]); const wide: Map<number, Wide> = all; for (const each of wide.values()) each.a = one;",
    ],
    ["", "const get = () => box; const wide: () => Wide = get; wide().a = one;"],
    ["", "try { throw box; } catch (error: any) { error.a = one; }"],
    ["const fill = (wide: Wide, value: unknown) => { wide.a = value; };", "fill(box, one);"],
    [
      "const fill = <Kind,>(wide: Kind, value: unknown) => { (wide as any).a = value; };",
      "fill(box, one);",
    ],
    ["function get(wide: Box): Wide { return wide; }", "get(box).a = one;"],
    ["", "const all = [box]; const wide: any[] = all; wide[0].a = one;"],
    ["", "const outer = { inner: box }; const wide: { inner: any } = outer; wide.inner.a = one;"],
    [
      "",
      "const all: Record<string, Box> = { box }; const wide: Record<string, Wide> = all; wide.box.a = one;",
    ],
    [
      "const fill = <Kind,>(all: Kind[], value: unknown) => { const wide: any = all[0]; wide.a = value; };",
      "fill([box], one);",
    ],
  ])("refuse the object that it hides: %s %s", (setup, store) => {
    expect(isProved(createHidden(setup, store, "held"))).toBe(false);
    expect(isProved(createHidden(setup, store, "spare"))).toBe(true);
  });

  it("refuse the object that a class with a wider field stores", () => {
    const setup = "class Narrow extends Base { override a = 1; }";
    const store = "const narrow = new Narrow(); narrow.keep(one); box.a = narrow.a;";
    expect(isProved(createHidden(setup, store, "held"))).toBe(false);
    expect(isProved(createHidden(setup, store, "spare"))).toBe(true);
  });
});

describe("contracts beside an object that a wider type hides inside another one", () => {
  const createDeep = (setup: string, store: string, read: string, stored: string) => `
const held = { _eventsCount: 5 };
const spare = { _eventsCount: 5 };
${setup}
export const put = () => {
  const box = new Box();
  const one: object = ${stored};
  ${store}
  const count = ${read};
  (process.getBuiltinModule("events").EventEmitter as any).call(count);
};
export const read = () => held._eventsCount;
TLA.contract(read, ({ exit }) => exit.ok && exit.value === 5);
`;
  const INNER = "class Box { inner: { a: number } = { a: 1 }; }";
  const FLAT = "class Box { a = 1; }";
  const fill = (constraint: string) =>
    `const fill = <Kind extends ${constraint}>(wide: Kind, value: any) => { (wide as { a: unknown }).a = value; };`;

  it.each([
    [INNER, "const wide: { inner: object } = box; wide.inner = { a: one };", "box.inner.a"],
    [INNER, "const wide: { inner: {} } = box; wide.inner = { a: one };", "box.inner.a"],
    [INNER, "const wide: { inner?: object } = box; wide.inner = { a: one };", "box.inner.a"],
    [INNER, "const wide: any = box; wide.inner = { a: one };", "box.inner.a"],
    [
      "class Box { list: { a: number }[] = [{ a: 1 }]; }",
      "const wide: object[] = box.list; wide[0] = { a: one };",
      "box.list[0].a",
    ],
    [
      "class Box { get: () => number = () => 1; }",
      "const wide: { get: object } = box; wide.get = () => one;",
      "box.get()",
    ],
    [`${FLAT} ${fill("object")}`, "fill(box, one);", "box.a"],
    [`${FLAT} ${fill("{}")}`, "fill(box, one);", "box.a"],
    [`${FLAT} ${fill("{ a: unknown }")}`, "fill(box, one);", "box.a"],
    [
      `${FLAT} const fill = <Kind extends { a: unknown }>(all: Kind[], value: any) => { all[0].a = value; };`,
      "fill([box], one);",
      "box.a",
    ],
  ])("refuse the object that it hides: %s %s", (setup, store, read) => {
    expect(isProved(createDeep(setup, store, read, "held"))).toBe(false);
    expect(isProved(createDeep(setup, store, read, "spare"))).toBe(true);
  });
});

describe("contracts beside an object that replaces a narrowed value", () => {
  const createNarrowed = (setup: string, body: string, stored: string) => `
const held = { _eventsCount: 5 };
const spare = { _eventsCount: 5 };
type Tagged = { kind: "n"; a: number } | { kind: "o"; a: object };
const host = process.getBuiltinModule("events").EventEmitter;
const get = (item: any) => item;
const one: object = ${stored};
${setup}
export const put = () => {
  try {
    "a".localeCompare("b");
    ${body}
    (process.getBuiltinModule("events").EventEmitter as any).call(count);
  } catch {}
};
export const read = () => held._eventsCount;
TLA.contract(read, ({ exit }) => exit.ok && exit.value === 5);
`;
  const SLOT = "let slot: number | object; const fill = () => { slot = one; };";
  const REVERSED = "const items: (number | object)[] = [1, one]; items[0] = 1; items.reverse();";
  const HOLDER = "class Item { a: number | object = one; } const item = new Item();";
  const PRIVATE =
    "class Item { #a: number | object = 1; fill() { this.#a = one; } take() { this.#a = 1; this.fill(); return this.#a; } }";

  it.each([
    ["", `${SLOT} slot = 1; fill(); const count = slot;`],
    ["", `${SLOT} slot = 1; [1].forEach(fill); const count = slot;`],
    ["", `${SLOT} slot = 1; fill(); const { slot: count } = { slot };`],
    [
      "",
      'let slot: unknown = 1; const fill = () => { slot = one; }; if (typeof slot !== "number") return; fill(); const count = slot;',
    ],
    [
      "",
      'let slot: Tagged; const fill = () => { slot = { kind: "o", a: one }; }; slot = { kind: "n", a: 1 }; fill(); const count = slot.a;',
    ],
    ["", `${REVERSED} const count = items[0];`],
    ["", `${REVERSED} const [count] = items;`],
    [HOLDER, "item.a = 1; Object.assign(item, new Item()); const count = item.a;"],
    [HOLDER, "item.a = 1; Object.assign(item, new Item()); const { a: count } = item;"],
    [PRIVATE, "const count = new Item().take();"],
    ["const hidden: number = one as any; let slot = 1;", "slot = hidden; const count = slot;"],
    [
      "const hidden: number = one as any; let slot = 1; const fill = () => { slot = hidden; };",
      "fill(); const count = slot;",
    ],
    ["", "const count = (one as any) || 1;"],
    ["", "const count = 1 && (one as any);"],
    ["", 'const count = "a".length > 0 ? one : 1;'],
    ["", "const wide: any = /a/; const alias = wide; alias.a = one; const count = wide;"],
    [
      "const box: any = { a: 1 };",
      'const count = 1; ("a".localeCompare("b"), box.a = /a/, box.a.b = one, (host as any).call(box.a));',
    ],
    ["", "(Math as any).max = () => one; const count = Math.max(5);"],
    ["", "(JSON as any).stringify = () => one; const count = JSON.stringify(5);"],
    ["", 'const own: any = Number; own.parseInt = () => one; const count = Number.parseInt("5");'],
    [
      "const change = () => { Math.max = (() => one) as any; };",
      "change(); const count = Math.max(5);",
    ],
  ])("refuse the object that it hides: %s %s", (setup, body) => {
    expect(isProved(createNarrowed(setup, body, "held"))).toBe(false);
    expect(isProved(createNarrowed(setup, body, "spare"))).toBe(true);
  });

  it.each([
    ["let slot = 1; const step = 2;", "(get(one), slot += step, (host as any).call(slot));"],
    ["", "(get(one), (host as any).call(held._eventsCount > 1));"],
    ["", "(host as any).call(JSON.stringify(held));"],
    ["", "(host as any).call(Object.keys(held).join());"],
    ["", "let slot: number | object = 1; slot = 2;"],
    ["", 'const slot: Tagged = { kind: "n", a: 1 }; slot.a;'],
    ["", "const slot = { a: 1 as number | string }; slot.a = 2; slot.a;"],
    [`let slot: number | object = 1; const fill = () => { slot = 2; };`, "slot = 3; fill();"],
    [
      "let slot: { a: number } | undefined; const fill = () => { slot = { a: 2 }; };",
      "slot = { a: 1 }; fill(); slot.a;",
    ],
    [
      "let slot: Item | Error; const fill = () => { slot = new Item(); }; class Item {}",
      "slot = new Item(); fill(); slot;",
    ],
  ])("keep a type that stays true: %s %s", (setup, body) => {
    const box = "const box = { a: 1, one }; const count = box.a;";
    expect(isProved(createNarrowed(setup, `${body} ${box}`, "held"))).toBe(true);
  });
});

describe("contracts beside an object that the host holds", () => {
  const createHeld = (fill: string, stored: string) => `
const held: any = { count: 5 };
const spare: any = { count: 5 };
export const hand = () => {
  process.getBuiltinModule("diagnostics_channel").channel("d").subscribe(() => {});
  const box: any = {};
  (process as any).give = box;
  ${fill.replace("ONE", stored)}
};
export const put = (): any => {
  const before = held.count;
  try { (process as any).give.one.count = 9; } catch {}
  return held.count === before;
};
TLA.contract(put, ({ exit }: any) => !exit.ok || exit.value === true);
`;

  it.each([
    "Object.assign(box, { one: ONE });",
    'Object.defineProperty(box, "one", { value: ONE });',
    "box.one = ONE;",
  ])("follow what the program then stores in it: %s", (fill) => {
    expect(isProved(createHeld(fill, "held"))).toBe(false);
    expect(isProved(createHeld(fill, "spare"))).toBe(true);
  });
});

describe("contracts beside an object that skipped code stores under another name", () => {
  const createStored = (store: string, stored: string, given = "host.call(box.a);") => `
const held = { _eventsCount: 5 };
const spare = { _eventsCount: 5 };
const shelf: any = { slot: undefined };
const host: any = process.getBuiltinModule("events").EventEmitter;
const fill = (item: any, value: unknown) => { item.a = value; };
const get = (item: any) => item;
export const put = () => {
  try {
    const box: any = { a: 0 };
    const one = ${stored};
    ${store}
    ${given}
  } catch {}
};
export const read = () => held._eventsCount;
TLA.contract(read, ({ exit }) => exit.ok && exit.value === 5);
`;

  it.each([
    "let wide: any = {}; wide = box; wide.a = one;",
    "let wide: any = {}; wide = box; wide.a ||= one;",
    "let wide: any = {}; wide = box; [wide.a] = [one];",
    "let wide: any = {}; wide.b = box; wide.b.a = one;",
    "for (const wide of [box]) wide.a = one;",
    "try { throw box; } catch (error: any) { error.a = one; }",
    "fill(box, one);",
    "get(box).a = one;",
    "shelf.slot = box; shelf.slot.a = one;",
  ])("refuse the object that the host then gets: %s", (store) => {
    expect(isProved(createStored(store, "held"))).toBe(false);
    expect(isProved(createStored(store, "spare"))).toBe(true);
  });

  it.each([
    "shelf.slot = one, host.call({});",
    "get(shelf).slot = 5, shelf.slot = one, host.call({});",
    "get(shelf).slot = one, host.call(5);",
  ])("keep an object that doesn't reach the host: %s", (store) => {
    expect(isProved(createStored(store, "held", ""))).toBe(true);
  });
});

describe("contracts beside a value that a function gives the host", () => {
  const HOST = `
const held = { count: 5, _eventsCount: 5 };
const spare = { count: 5, _eventsCount: 5 };
`;
  const createGiving = (given: string, code: string, read = "held._eventsCount === 5") => `${HOST}
const give = () => ${given};
export const put = (size: number) => { try { ${code.replaceAll("GIVEN", given)} } catch {} };
export const peek = () => (${read} ? 1 : 0);
TLA.contract(peek, ({ exit }) => exit.ok && exit.value === 1);
`;
  const EVENTS = '(process.getBuiltinModule("events") as any).EventEmitter';
  const RUN = 'new (process.getBuiltinModule("async_hooks") as any).AsyncLocalStorage().run';

  it.each([
    `${EVENTS}.call(${RUN}(1, () => GIVEN));`,
    `${EVENTS}.call(${RUN}(1, () => { if (size) { return GIVEN; } return 1; }));`,
    `"a".localeCompare("b", ${EVENTS}.call(${RUN}(1, function* () { yield GIVEN; }).next().value));`,
    `${EVENTS}.call(${RUN}(1, give));`,
    `${EVENTS}.call(${RUN}(1, () => () => GIVEN)());`,
    `${EVENTS}.call(${RUN}(1, () => [GIVEN])[0]);`,
    `try { ${RUN}(1, () => { throw GIVEN; }); } catch (error) { ${EVENTS}.call(error); }`,
    `const { box } = ${RUN}(1, () => ({ box: GIVEN })); ${EVENTS}.call(box);`,
    `const one = ${RUN}(1, () => GIVEN); one._eventsCount = 0;`,
    `const one = ${RUN}(1, () => process); one.box = GIVEN; ${EVENTS}.call((process as any).box);`,
    `${EVENTS}.call(new Proxy({} as any, { get: () => GIVEN }).box);`,
    `${EVENTS}.call(new Proxy({} as any, { get() { return GIVEN; } }).box);`,
    `const traps = { get: () => GIVEN }; ${EVENTS}.call(new Proxy({} as any, traps).box);`,
    `${EVENTS}.call((setTimeout(() => GIVEN, 1) as any)._onTimeout());`,
    `${EVENTS}.call((setTimeout(() => GIVEN, 1).unref() as any)._onTimeout());`,
    `const bus = new ${EVENTS}(); bus.on("a", () => GIVEN); ${EVENTS}.call(bus.listeners("a")[0]());`,
    `const bus = new ${EVENTS}();
     for (let at = 0; at < 2; at++) {
       if (at) ${EVENTS}.call(bus.listeners("a")[0]());
       bus.on("a", () => GIVEN);
     }`,
  ])("follow the value through %s", (code) => {
    expect(isProved(createGiving("held", code))).toBe(false);
    expect(isProved(createGiving("spare", code))).toBe(true);
  });

  it.each([
    `const bus = new ${EVENTS}(); (size ? bus : ({} as any))._events = GIVEN; bus.on("added", () => {});`,
    `const bus = new ${EVENTS}(); (size ? bus : (give() as any))._events = GIVEN; bus.on("added", () => {});`,
    `const bus = new ${EVENTS}();
     ${RUN}(1, () => (size ? bus : give()))._events = GIVEN;
     bus.on("added", () => {});`,
  ])("follow an object that %s stores in what may be the host's own", (code) => {
    const read = "(held as any).added === undefined";
    expect(isProved(createGiving("held", code, read))).toBe(false);
    expect(isProved(createGiving("spare", code, read))).toBe(true);
  });

  it.each([
    "const timer = setTimeout(() => give(), 1); clearTimeout(timer);",
    "const timer = setTimeout(give, 1); timer.unref(); clearTimeout(timer);",
    '"a".localeCompare("b", clearTimeout(setTimeout(() => give(), 1).unref()) as any);',
    `const kept = ${RUN}(1, () => 2); console.log(kept);`,
    `const bus = new ${EVENTS}(); bus.on("a", () => {}); bus.emit("a");`,
  ])("keep an object that the host can't get from %s", (code) => {
    expect(isProved(createGiving("held", code))).toBe(true);
  });
});

describe("contracts beside a static field that runs the caller's code", () => {
  const createClass = (type: string, member: string, read: string) => `
export const put = (given: ${type}) => { class Item { ${member} } return ${read}; };
TLA.contract(put, ({ exit }) => !exit.ok || exit.value === 1);
`;

  it.each([
    ["any", "static size = given();"],
    ["any", "static size = new given();"],
    ["any", "static size = given.size;"],
    ["any", "static size = `${given}`;"],
    ["any", "static #size = given();"],
    ["any", "static accessor size = given();"],
    ["new () => object", "static size = new given();"],
  ])("forget the built-ins for %s and %s", (type, member) => {
    expect(isProved(createClass(type, member, "Math.max(1, 0)"))).toBe(false);
    expect(isProved(createClass(type, member, "1 + 0"))).toBe(true);
  });
});
