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

const isProved = (body: string) => {
  try {
    const source = compileSymbolicProofSpec({
      source: desugar(`${HEADER}${body}`, "spec.ts", "prove"),
      fileName: "spec.ts",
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
