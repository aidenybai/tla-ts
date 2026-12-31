import { describe, expect, it } from "vite-plus/test";
import { desugar } from "../../src/contracts/desugar";
import { TlaTypeScriptError } from "../../src/errors";
import { compileSymbolicProofSpec } from "../../src/typescript/symbolic/proof";

const HEADER = `import { TLA } from "tla";
import { AsyncLocalStorage } from "node:async_hooks";
import { createHash } from "node:crypto";
import { channel, tracingChannel } from "node:diagnostics_channel";
const events: any = channel("skipped-code");
`;

const SAME = "exit.ok && exit.value === args[0]";

const isProved = (body: string, files = new Map<string, string>()) => {
  try {
    const source = compileSymbolicProofSpec({
      source: desugar(`${HEADER}${body}`, "spec.ts", "prove"),
      fileName: "/spec.ts",
      files,
    }).source;
    const definitions = [...source.matchAll(/\n\w+Contract[^\n]* ==\n([\s\S]*?)\n\n/g)];
    return definitions.length > 0 && definitions.every((found) => found[1].trim() === "TRUE");
  } catch (error) {
    if (error instanceof TlaTypeScriptError) return false;
    throw error;
  }
};

const createPut = (body: string, claim = SAME, setup = "") => `${setup}
export const put = (size: number): number => {
  ${body}
  return size;
};
TLA.contract(put, ({ args, exit, pre, post }: any) => ${claim});
`;

const createTry = (body: string, claim = SAME, setup = "") =>
  createPut(`try { ${body} } catch {}`, claim, setup);

const REFUSED = '"a".localeCompare("b");';

const HELD = "const held = { count: 0 };";

const NOTHING = "exit.ok && TLA.modifies(() => [])";

describe("contracts of a call that the prover can't follow in part", () => {
  it.each([
    ["a refused call", REFUSED],
    ["text of a number", "String(size);"],
    ["a refused call after one that it follows", `[1].values().take(1).toArray(); ${REFUSED}`],
    ["a refused call in a callback", `[1, 2].values().map(() => { ${REFUSED} }).toArray();`],
    ["a method of a hash that it doesn't know", 'createHash("sha256").write("a");'],
    ["listeners of a hash", 'createHash("sha256").on("a", () => {}).emit("a");'],
    ["a subscriber that throws", "events.subscribe(() => { throw 1; }); events.publish(size);"],
    [
      "a subscriber that is a generator",
      "events.subscribe(function* () {}); events.publish(size);",
    ],
    ["a subscriber that reads its argument", "events.subscribe(() => size); events.publish(1);"],
    ["a timer", "setTimeout(() => {}, 1);"],
    ["a write to a local variable", `let seen = 0; seen = 1; ${REFUSED}`],
  ])("prove what holds whatever it does, for %s", (_name, body) => {
    expect(isProved(createTry(body))).toBe(true);
  });

  it.each([
    ["the hash of a module", 'const held = createHash("sha256");', "held.copy();"],
    ["a list of a module", "const held = [1, 2, 3];", `held.map(String); ${REFUSED}`],
    ["a segmenter of a module", 'const held = new Intl.Segmenter("en");', "held.segment(1);"],
  ])("prove what holds when the refused part reads %s", (_name, setup, body) => {
    expect(isProved(createTry(`${body} String(size);`, SAME, setup))).toBe(true);
  });

  it.each([
    ["a field that it writes", `held.count = 1; ${REFUSED}`],
    ["a field that it may write later", `${REFUSED} held.count = 1;`],
    [
      "a field that a callback writes",
      `[1].values().map(() => { held.count = 1; ${REFUSED} }).toArray();`,
    ],
    [
      "a field that a listener writes",
      'createHash("sha256").on("a", () => { held.count = 1; }).emit("a");',
    ],
    [
      "a field that a function writes",
      `const bump = () => { held.count = 1; }; ${REFUSED} bump();`,
    ],
  ])("refuse a claim that nothing changed for %s", (_name, body) => {
    const claim = "exit.ok && post(() => held.count) === pre(() => held.count)";
    expect(isProved(createTry(body, claim, HELD))).toBe(false);
    expect(isProved(createTry(body, NOTHING, HELD))).toBe(false);
  });

  it.each([
    ["a variable that it assigns", `let seen = 0; try { ${REFUSED} seen = 1; } catch {}`, "seen"],
    [
      "a variable that its function assigns",
      `let seen = 0; const bump = () => { seen = 1; }; try { ${REFUSED} bump(); } catch {}`,
      "seen",
    ],
    [
      "a variable that a catch assigns",
      `let seen = 0; try { ${REFUSED} } catch { seen = 1; }`,
      "seen",
    ],
    [
      "a list that it fills",
      `const seen: any[] = []; try { ${REFUSED} seen.push(1); } catch {}`,
      "seen.length",
    ],
    [
      "an iterator that it moves",
      `const seen = [0, 1].values(); try { ${REFUSED} seen.next(); } catch {}`,
      "seen.next().value",
    ],
    [
      "a store that it enters",
      `const seen: any = new AsyncLocalStorage(); try { ${REFUSED} seen.enterWith(1); } catch {}`,
      "(seen.getStore() ?? 0)",
    ],
    [
      "a channel that it subscribes to",
      `try { ${REFUSED} events.subscribe(() => {}); } catch {}`,
      "(events.hasSubscribers ? 1 : 0)",
    ],
  ])("refuse to read %s", (_name, body, read) => {
    expect(isProved(createPut(`${body} if (${read} !== 0) return -1;`))).toBe(false);
  });

  it.each([
    ["how it ends", `try { ${REFUSED} } catch { return 1; }`],
    ["that it may not throw", `try { ${REFUSED} } catch { return size; } return 1;`],
    ["return", `try { ${REFUSED} return 1; } catch {}`],
    ["a return in a finally", `try { ${REFUSED} } finally { return 1; }`],
    ["break", `for (;;) { try { ${REFUSED} break; } catch {} return 1; }`],
    ["continue", `for (const item of [1, 2]) { try { ${REFUSED} continue; } catch {} return 1; }`],
  ])("refuse a claim that skips %s", (_name, body) => {
    expect(isProved(createPut(body))).toBe(false);
  });

  it.each([
    ["return", `try { ${REFUSED} return size; } catch {}`],
    ["return with a value that it can't follow", `try { return ${REFUSED} } catch {}`, "exit.ok"],
    [
      "return with a value of its own",
      `try { const own = size; ${REFUSED} return own; } catch {}`,
      "exit.ok",
    ],
    ["break", `for (;;) { try { ${REFUSED} break; } catch { return size; } }`],
    ["continue", `for (const item of [1, 2]) { try { ${REFUSED} continue; } catch {} }`],
    [
      "a labelled break",
      `outer: for (;;) { for (;;) { try { ${REFUSED} break outer; } catch { break outer; } } }`,
    ],
    ["a break of its own loop", `try { for (;;) { ${REFUSED} break; } } catch {}`],
    ["a break of its own switch", `try { switch (size) { case 1: ${REFUSED} break; } } catch {}`],
  ])("prove what holds when it may leave by %s", (_name, body, claim = SAME) => {
    expect(isProved(createPut(body, claim))).toBe(true);
  });

  it.each([
    ["a value that it can't follow", `try { return ${REFUSED} } catch {}`],
    ["a value of its own", `try { const size = 1; ${REFUSED} return size; } catch {}`],
    ["a value that it changes", `let own = size; try { ${REFUSED} own = 1; return own; } catch {}`],
  ])("refuse a claim about a return of %s", (_name, body) => {
    expect(isProved(createPut(body))).toBe(false);
  });

  it("refuse a part without a catch, which may throw", () => {
    expect(isProved(createPut(`try { ${REFUSED} } finally {}`))).toBe(false);
  });

  it("refuse the calls of a function whose code it skips", () => {
    expect(
      isProved(`const note = (size: number) => size;
export const put = (size: number): number => {
  try { ${REFUSED} note(size); } catch {}
  return size;
};
TLA.contract(note, ({ args, exit }: any) => exit.value === args[0]);
TLA.contract(put, (call: any) => TLA.assumes(note, ({ exit }: any) => exit.ok) && call.exit.value === 1);
`),
    ).toBe(false);
  });
});

describe("claims beside an export that the prover can't follow", () => {
  const createBeside = (setup: string, change: string, read: string) => `${setup}
export const change = () => { ${change} ${REFUSED} };
export const look = (size: number): number => (${read} ? size : -1);
TLA.contract(look, ({ args, exit }: any) => ${SAME});
`;

  it("prove what reads no state", () => {
    expect(isProved(createBeside(HELD, "held.count = 1;", "size === size"))).toBe(true);
  });

  it.each([
    ["a variable", "let held = 0;", "held = 1;", "held === 0"],
    ["a field", HELD, "held.count = 1;", "held.count === 0"],
    ["a list", "const held: number[] = [];", "held.push(1);", "held.length === 0"],
    ["a map", "const held = new Map();", "held.set(1, 1);", "held.size === 0"],
    [
      "a private field",
      "class Box { #count = 0; bump() { this.#count = 1; } read() { return this.#count; } } const held = new Box();",
      "held.bump();",
      "held.read() === 0",
    ],
    ["a frozen object", HELD, "Object.freeze(held);", "!Object.isFrozen(held)"],
    ["an iterator", "const held = [0, 1].values();", "held.next();", "held.next().value === 0"],
    [
      "a store",
      "const held: any = new AsyncLocalStorage();",
      "held.enterWith(1);",
      "held.getStore() === undefined",
    ],
    ["a channel", "", "events.subscribe(() => {});", "!events.hasSubscribers"],
  ])("refuse to read %s that it may change", (_name, setup, change, read) => {
    expect(isProved(createBeside(setup, change, read))).toBe(false);
  });
});

describe("TLA.modifies of a call that the prover can't follow in part", () => {
  it.each([
    ["a primitive", `${REFUSED}`],
    ["a list of its own", `const own = [1]; own[0] = 2; ${REFUSED}`],
    ["a subscriber that reads", `events.subscribe(() => size); ${REFUSED}`],
    [
      "a subscriber that reads an own field",
      `const own = { size }; events.subscribe(() => own.size + 1); ${REFUSED}`,
    ],
    [
      "a callback's message",
      `events.subscribe((message: any) => JSON.stringify(message)); ${REFUSED}`,
    ],
  ])("proves that nothing changes for %s", (_name, body) => {
    expect(isProved(createTry(body, NOTHING))).toBe(true);
  });

  it.each([
    ["a variable of a module", "held = 1;", "let held = 0;"],
    ["a field of a function", "(note as any).count = 1;", "const note = () => 1;"],
    [
      "a field of a function that an object holds",
      "const own: any = { note }; own.note.count = 1;",
      "const note = () => 1;",
    ],
    [
      "a field that Object.assign adds",
      "Object.assign(note, { count: 1 });",
      "const note = () => 1;",
    ],
    ["a static field", "(Box as any).count = 1;", "class Box {}"],
    [
      "an object of an earlier call",
      "const own = { count: 0 }; events.subscribe(() => { own.count++; });",
      "",
    ],
    [
      "an inner object of an earlier call",
      "const own = { list: [0] }; events.subscribe(() => { own.list.push(1); });",
      "",
    ],
    ["a variable of an earlier call", "let own = 0; events.subscribe(() => { own++; });", ""],
    ["a variable in a pattern", "let own = 0; events.subscribe(() => { [own] = [1]; });", ""],
  ])("refuses %s", (_name, body, setup) => {
    expect(isProved(createTry(`${body} ${REFUSED}`, NOTHING, setup))).toBe(false);
  });

  it.each([
    ["a field", "held: { count: number }", "held.count = 1;"],
    ["an element", "held: number[]", "held.push(1);"],
    ["a destructured argument", "{ list }: { list: number[] }", "list.push(1);"],
    ["a rest argument", "...held: number[][]", "held[0].push(1);"],
    ["an argument that a cast hides", "held: number", "(held as any).push(1);"],
    [
      "an argument in a callback",
      "held: { count: number }[]",
      "held.forEach((item) => { item.count = 1; });",
    ],
  ])("refuses a call that may change %s", (_name, parameter, body) => {
    expect(
      isProved(`export const put = (${parameter}): number => {
  try { ${REFUSED} ${body} } catch {}
  return 1;
};
TLA.contract(put, ({ exit }: any) => ${NOTHING});
`),
    ).toBe(false);
  });
});

describe("contracts whose code uses diagnostics channels", () => {
  it.each([
    ["a subscriber per call", "events.subscribe(() => {}); events.publish(size);"],
    [
      "a subscriber that ends itself",
      "const note = () => { events.unsubscribe(note); }; events.subscribe(note); events.publish(1);",
    ],
    ["a channel named by a symbol", "channel(Symbol('own')).subscribe(() => {});"],
    [
      "a traced call",
      "const calls: any = tracingChannel('own'); calls.subscribe({ start() {}, end() {} }); calls.traceSync(() => size, { size });",
    ],
  ])("prove %s", (_name, body) => {
    expect(isProved(createPut(body))).toBe(true);
  });

  it.each([
    [
      "what a store holds while it runs",
      "const own: any = new AsyncLocalStorage(); events.bindStore(own); return events.runStores(size, () => own.getStore());",
      true,
    ],
    [
      "what a store holds after it ran",
      "const own: any = new AsyncLocalStorage(); events.bindStore(own); events.runStores(size, () => 1); return own.getStore();",
      false,
    ],
    [
      "the keys of a tracing channel",
      "const calls: any = tracingChannel('own'); return Object.keys(calls).length === 0 && 'start' in calls ? size : -1;",
      true,
    ],
    [
      "how a subscriber that isn't a function fails",
      "try { events.subscribe(1); } catch (error: any) { return error.code === 'ERR_INVALID_ARG_TYPE' ? size : -1; } return -1;",
      true,
    ],
  ])("know %s", (_name, body, isRight) => {
    expect(isProved(createPut(body))).toBe(isRight);
  });

  it.each([
    [
      "counts the messages",
      "let count = 0;",
      "count = 0; events.subscribe(() => { count += 1; }); events.publish(1); return count === 1 ? size : -1;",
    ],
    [
      "sees its own count grow",
      "let last = 0;",
      "let own = 0; events.subscribe(() => { own += 1; last = own; }); events.publish(1); return last === 1 ? size : -1;",
    ],
    [
      "finds no subscriber",
      "",
      "const isActive = events.hasSubscribers; events.subscribe(() => {}); return isActive ? -1 : size;",
    ],
  ])(
    "refuse a claim that forgets the subscribers of earlier calls and %s",
    (_name, setup, body) => {
      expect(isProved(createPut(body, SAME, setup))).toBe(false);
    },
  );
});

describe("contracts whose code uses iterator helpers", () => {
  it.each([
    [
      "next while the helper runs",
      "const own: any = [1, 2].values().map(() => own.next()); try { own.next(); } catch (error) { return error instanceof TypeError ? size : -1; } return -1;",
    ],
    [
      "what drop reads",
      "let reads = 0; const own: any = Iterator.prototype.drop.call({ next: () => ({ done: false, get value() { return ++reads; } }) } as any, 2); return own.next().value === 1 ? size : -1;",
    ],
    [
      "concat with a negative length",
      "const own: any = { length: -1, [Symbol.isConcatSpreadable]: true }; return [1].concat(own).length === 1 ? size : -1;",
    ],
  ])("know %s", (_name, body) => {
    expect(isProved(createPut(body))).toBe(true);
  });
});

const BOX = "const box = { count: 1 };";

const IS_SAME_BOX = "box.count === 1";

const createChange = (setup: string, change: string, read: string) =>
  createPut(`${setup} try { ${REFUSED} ${change} } catch {} return ${read} ? size : -1;`);

describe("contracts that read what a skipped part may reach", () => {
  it.each([
    ["an object", BOX, "box.count = 2;", IS_SAME_BOX],
    ["another name", `${BOX} const same = box;`, "same.count = 2;", IS_SAME_BOX],
    ["a field", `${BOX} const holder = { box };`, "holder.box.count = 2;", IS_SAME_BOX],
    [
      "a key of a Map",
      `${BOX} const held = new Map([[box, 1]]);`,
      "for (const key of held.keys()) key.count = 2;",
      IS_SAME_BOX,
    ],
    [
      "a function of a function",
      `${BOX} const change = () => { box.count = 2; }; const outer = () => change();`,
      "outer();",
      IS_SAME_BOX,
    ],
    [
      "a getter",
      `${BOX} const held = { get change() { box.count = 2; return 1; } };`,
      "held.change;",
      IS_SAME_BOX,
    ],
    [
      "a bound receiver",
      `${BOX} const change = function (this: any) { this.count = 2; }.bind(box);`,
      "change();",
      IS_SAME_BOX,
    ],
    ["a proxy", `${BOX} const held = new Proxy(box, {});`, "held.count = 2;", IS_SAME_BOX],
    [
      "a field of a class",
      `${BOX} class Change { made = (box.count = 2); }`,
      "new Change();",
      IS_SAME_BOX,
    ],
    [
      "a private method",
      `${BOX} class Change { #go() { box.count = 2; } go() { this.#go(); } } const held = new Change();`,
      "held.go();",
      IS_SAME_BOX,
    ],
    [
      "a prototype",
      `${BOX} const held = Object.create({ go() { box.count = 2; } });`,
      "held.go();",
      IS_SAME_BOX,
    ],
    [
      "a cause",
      `${BOX} const held: any = new Error("a", { cause: box });`,
      "held.cause.count = 2;",
      IS_SAME_BOX,
    ],
    ["a list", "const held = [1];", "held.push(2);", "held.length === 1"],
    ["a Map", "const held = new Map([[1, 1]]);", "held.set(2, 2);", "[...held].length === 1"],
    [
      "a list in a list",
      "const inner = [1]; const held = [inner];",
      "inner[0] = 2;",
      'held.join() === "1"',
    ],
    ["a variable", "let made = 1;", "made += 1;", "made === 1"],
    ["a variable in a callback", "let made = 1;", "[1].map(() => { made = 2; });", "made === 1"],
    ["a variable that it sets", "let made = 1;", "made = 2;", "made === 1"],
    ["a variable that it sets twice", "let made = 1;", "made = 2; made = 3;", "made !== 2"],
    [
      "a variable that it sets to a changed one",
      "let made = 1; let other = 1;",
      "other = 5; made = other;",
      "made !== 5",
    ],
    [
      "a variable that a function sets, too",
      "let made = 1; const change = () => { made = 3; };",
      "made = 2; change();",
      "made !== 3",
    ],
    ["a variable that it declares again", "var made = 1;", "var made = 2; made = 3;", "made !== 2"],
    [
      "a function that reads its own variable",
      "const own = 1; let run = () => own;",
      "const own = 5; run = () => own;",
      "run() === 1",
    ],
    [
      "a function that it makes",
      "let run: any = undefined;",
      'run = () => 1; Object.defineProperty(run, "length", { value: 5 });',
      "run === undefined || run.length === 0",
    ],
    [
      "a pattern that it makes",
      "let held = /b/g;",
      'held = /a/g; held.test("a");',
      "held.lastIndex === 0",
    ],
    [
      "a builtin that is an argument",
      "const held: any = {}; const change = (held: any) => { held.max = () => 9; };",
      "change(Math);",
      "Math.max(1, 0) === 1",
    ],
    ["a builtin", "const held: any = Math;", "held.max = () => 9;", "Math.max(1, 0) === 1"],
    [
      "a builtin behind a proxy",
      "const held: any = new Proxy(Math, {});",
      "held.max = () => 9;",
      "Math.max(1, 0) === 1",
    ],
    [
      "a builtin that a variable holds since",
      "let held: any = {};",
      "held = Math; held.max = () => 9;",
      "Math.max(1, 0) === 1",
    ],
    [
      "an object that an iterator gives",
      `${BOX} const held: any = [box].values();`,
      "held.next().value.count = 2;",
      IS_SAME_BOX,
    ],
    [
      "a proxy that it revokes",
      `${BOX} const { proxy, revoke } = Proxy.revocable(box, {});`,
      "revoke();",
      "proxy.count === 1",
    ],
    [
      "a parameter through the arguments",
      'const [list, read] = (Function("count", "return [arguments, () => count]") as any)(1);',
      "list[0] = 2;",
      "read() === 1",
    ],
    [
      "a variable of a compiled function",
      'const [change, read] = (Function("let count = 1; return [() => { count = 2; }, () => count]") as any)();',
      "change();",
      "read() === 1",
    ],
    [
      "a builtin in a list",
      "const held: any = [Math];",
      "held[0].max = () => 9;",
      "Math.max(1, 0) === 1",
    ],
  ])("know that it may change %s", (_name, setup, change, read) => {
    expect(isProved(createChange(setup, change, read))).toBe(false);
    expect(isProved(createChange(setup, "", read))).toBe(true);
  });

  it.each([
    ["a variable that it may not set", "let made = 1;", "made = 2;", "made === 2"],
    ["an iterator", "const held = [1, 2].values();", "held.next();", "held.next().value === 1"],
    [
      "a generator",
      `${BOX} const held = (function* () { box.count = 2; yield 1; })();`,
      "held.next();",
      IS_SAME_BOX,
    ],
    [
      "the arguments of an outer function",
      `${BOX} const held = (function (_box: any) { return () => { arguments[0].count = 2; }; })(box);`,
      "held();",
      IS_SAME_BOX,
    ],
    [
      "a module of Node",
      'const held: any = process.getBuiltinModule("events"); const before = held.defaultMaxListeners;',
      "held.setMaxListeners(20);",
      "held.defaultMaxListeners === before",
    ],
    [
      "a subscriber",
      `${BOX} const change = () => { box.count = 2; }; events.subscribe(change);`,
      "events.publish(1);",
      IS_SAME_BOX,
    ],
    [
      "a store",
      `${BOX} const store: any = new AsyncLocalStorage(); store.enterWith?.(box);`,
      "store.getStore().count = 2;",
      IS_SAME_BOX,
    ],
  ])("refuse a claim about what it changes by %s", (_name, setup, change, read) => {
    expect(isProved(createChange(setup, change, read))).toBe(false);
  });

  it.each([
    ["a list", "const held = [1];", "of held", "if (held.length < 2) held.push(each);"],
    [
      "a Map",
      "const held = new Map([[1, 1]]);",
      "of held",
      "if (held.size < 2) held.set(2, each[0]);",
    ],
    ["a Set", "const held = new Set([1]);", "of held", "if (held.size < 2) held.add(2);"],
  ])(
    "refuse a claim about the turns of a loop over %s that it changes",
    (_name, setup, head, change) => {
      const body = `${setup} let turns = 0; for (const each ${head}) { turns++; try { ${REFUSED} ${change} } catch {} } return turns === 1 ? size : -1;`;
      expect(isProved(createPut(body))).toBe(false);
      expect(isProved(createPut(body.replace(change, "")))).toBe(true);
    },
  );

  it.each([
    [
      "calls a function of the first",
      `${BOX} let run = () => {};`,
      "run = () => { box.count = 2; };",
      "",
      "run();",
      IS_SAME_BOX,
    ],
    [
      "changes what the variable of a kept function holds since",
      "let box = { count: 1 }; const held: any = {};",
      "held.go = () => { box.count = 2; };",
      "box = { count: 1 }; const seen = box;",
      "held.go();",
      "seen.count === 1",
    ],
    [
      "sets a variable by a function of the first",
      "let made = 1; const held: any = {};",
      "held.go = () => { made = 2; };",
      "made = 1;",
      "held.go();",
      "made === 1",
    ],
    [
      "changes an object that the first kept",
      "let box = { count: 1 }; const seen = box; const held: any = {};",
      "const own = box; held.go = () => { own.count = 2; };",
      "box = { count: 1 };",
      "held.go();",
      "seen.count === 1",
    ],
  ])("refuse a claim when a second part %s", (_name, setup, first, between, second, read) => {
    const body = `${setup} try { ${REFUSED} ${first} } catch {} ${between}`;
    expect(isProved(createChange(body, second, read))).toBe(false);
  });

  it.each([
    [
      "its receiver",
      "const own = { count: 1, run() { try { REFUSED this.count = 2; } catch {} } }; own.run(); const count = own.count;",
    ],
    [
      "the parent of its receiver",
      "let count = 1; const own: any = { __proto__: { go() { count = 2; } }, run() { try { REFUSED super.go(); } catch {} } }; own.run();",
    ],
    [
      "its arguments",
      "const box = { count: 1 }; (function (_box: any) { try { REFUSED arguments[0].count = 2; } catch {} })(box); const count = box.count;",
    ],
    [
      "a class that it makes an instance of",
      "class Box { static count = 1; constructor() { try { REFUSED (new.target as any).count = 2; } catch {} } } new Box(); const count = Box.count;",
    ],
  ])("refuse a claim about what a part changes through %s", (_name, body) => {
    expect(
      isProved(createPut(`${body.replace("REFUSED", REFUSED)} return count === 1 ? size : -1;`)),
    ).toBe(false);
  });

  it.each([
    [
      "another argument",
      "held: { isSet: boolean }, other: { isSet: boolean }",
      "const before = other.isSet;",
      "held.isSet = !before;",
      "other.isSet === before",
    ],
    [
      "an argument of any type",
      "held: any, other: { count: number }",
      "const before = other.count;",
      "held.count = 2;",
      "other.count === before",
    ],
    [
      "an element of a copied list",
      "held: { isSet: boolean }[]",
      "const before = held[0]?.isSet; const copy = held.slice();",
      "copy[0].isSet = !before;",
      "held[0]?.isSet === before",
    ],
    [
      "a field of a copy",
      "held: any, other: { count: number }",
      "const before = other.count; const copy: any = { ...held };",
      "copy.other.count = 2;",
      "other.count === before",
    ],
    [
      "an object that another argument holds",
      "held: { box: any }, other: { box: any }",
      `${BOX} held.box = box;`,
      "other.box.count = 2;",
      IS_SAME_BOX,
    ],
    [
      "an object that an argument of any type holds",
      "held: { box: any }, other: any",
      `${BOX} held.box = box;`,
      "other.box.count = 2;",
      IS_SAME_BOX,
    ],
    [
      "a builtin that is an argument",
      "held: object",
      "",
      "(held as any).max = () => 9;",
      "Math.max(1, 0) === 1",
    ],
  ])("know that a part may change %s", (_name, parameters, setup, change, read) => {
    const createCall = (part: string) => `export const put = (${parameters}) => {
  ${setup}
  try { ${REFUSED} ${part} } catch {}
  return ${read} ? 1 : 2;
};
TLA.contract(put, ({ exit }: any) => exit.value === 1);
`;
    expect(isProved(createCall(change))).toBe(false);
    expect(isProved(createCall(""))).toBe(true);
  });

  it("refuse a claim about what a second part does by a caller's function that the first kept", () => {
    const body = `${BOX}
  let mine: any = held;
  const own: any = {};
  try { ${REFUSED} own.go = mine.go; } catch {}
  mine = undefined;
  other.box = box;
  try { ${REFUSED} own.go(); } catch {}
  return box.count;`;
    expect(
      isProved(`export const put = (held: any, other: { box: any }) => { ${body} };
TLA.contract(put, ({ exit }: any) => exit.value === 1);
`),
    ).toBe(false);
  });

  it("know that a part may change a variable of another module", () => {
    const files = new Map([
      [
        "/counter.ts",
        "export const createCounter = () => { let count = 1; return { change: () => { count = 2; }, read: () => count }; };",
      ],
    ]);
    const createCount = (change: string) =>
      createPut(
        `const { change, read } = createCounter(); const turns = [1].values(); try { ${REFUSED} ${change} } catch {} return read() === 1 ? size : -1;`,
        SAME,
        'import { createCounter } from "./counter.ts";',
      );
    expect(isProved(createCount("change();"), files)).toBe(false);
    expect(isProved(createCount("turns.next(); change();"), files)).toBe(false);
    expect(isProved(createCount(""), files)).toBe(true);
  });

  it("refuse a claim about a setting of Node that a part changes", () => {
    const body = `const before = emitters.defaultMaxListeners;
  try { ${REFUSED} emitters.setMaxListeners(20); } catch {}
  return emitters.defaultMaxListeners === before ? size : -1;`;
    expect(isProved(createPut(body, SAME, 'import emitters from "node:events";'))).toBe(false);
  });

  it("refuse a claim about an object that a caller's code changes through a function of the part", () => {
    const body = `let box = { count: 1 };
  try { ${REFUSED} held.change = () => { box.count = 2; }; } catch {}
  box = { count: 1 };
  const seen = box;
  [1].includes(1, held);
  return seen.count;`;
    expect(
      isProved(`export const put = (held: any) => { ${body} };
TLA.contract(put, ({ exit }: any) => exit.value === 1);
`),
    ).toBe(false);
  });

  it.each([
    ["a flag that it sets", "let isDone = false;", "isDone = true;", "(isDone || !isDone)"],
    ["a variable that it empties", "let made: any = 1;", "made = undefined;", "(made ?? 1) === 1"],
    ["a function that it replaces", "let run = () => 1;", "run = () => 2;", "run() < 3"],
    ["a variable that it copies", "let made = 0;", "made = size;", "made === made"],
    [
      "a variable that nothing reads",
      "let made = 1; let other = 1;",
      "other += 1; made = other;",
      "true",
    ],
    [
      "a loop that it continues",
      "let turns = 0; outer: for (const each of [1, 2]) { turns += each; try { String(size); continue outer; } catch {} }",
      "",
      "turns === 3",
    ],
  ])("prove what holds for %s", (_name, setup, change, read) => {
    expect(isProved(createChange(setup, change, read))).toBe(true);
  });
});
