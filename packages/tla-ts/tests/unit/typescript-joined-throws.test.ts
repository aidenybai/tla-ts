import { describe, expect, it } from "vite-plus/test";
import { holdsInNode, isProved } from "./contract-harness";

const create = (body: string, claim: string) =>
  `export const run = (given: any): any => { let count = 1; let closed = 0; ${body} };
TLA.contract(run, ({ exit }) => !exit.ok || ${claim});`;

const STEPS = '"a" in given; count = 2; ({ ...given }); count = 3;';
const CLOSING = `const list: any = {
  [Symbol.iterator]() { return this; },
  next() { return { done: false, value: undefined }; },
  return() { closed = count; return {}; },
};`;

const REGIONS = [
  ["a catch", `try { ${STEPS} } catch {} return count;`],
  ["a finally", `try { try { ${STEPS} } finally { closed = count; } } catch {} return closed;`],
  [
    "a loop that closes its iterator",
    `${CLOSING} try { for (const _item of list) { ${STEPS} break; } } catch {} return closed;`,
  ],
  [
    "a default of a list pattern",
    `${CLOSING} const read = () => { ${STEPS} return 1; }; try { const [_first = read()] = list; } catch {} return closed;`,
  ],
  [
    "a generator",
    `const list = function* () { ${STEPS} yield 1; }; try { for (const _item of list()) {} } catch {} return count;`,
  ],
  [
    "a using declaration",
    `try { using _held = { [Symbol.dispose]() { closed = count; } }; ${STEPS} } catch {} return closed;`,
  ],
  [
    "a generator and a loop over it",
    `const list = function* () { "a" in given; count = 2; try { yield 1; } finally { closed = count; } };
try { for (const _item of list()) { ({ ...given }); count = 3; } } catch { closed ||= 1; } return closed;`,
  ],
  ["a callback", `try { [1].forEach(() => { ${STEPS} }); } catch {} return count;`],
  ["an inner function", `const step = () => { ${STEPS} }; try { step(); } catch {} return count;`],
];

const THROWS_FIRST = '[new Proxy({}, { has() { throw new Error("has"); } })]';
const THROWS_LATER = '[new Proxy({}, { ownKeys() { throw new Error("keys"); } })]';

describe("contracts on a call in which the caller's code may throw twice", () => {
  it.each(REGIONS)("tells both throws apart in %s", (_title, body) => {
    for (const [index, given] of [THROWS_FIRST, THROWS_LATER, "[{}]"].entries()) {
      const program = create(body, `exit.value !== ${index + 1}`);
      expect(holdsInNode(program, given)).toBe(false);
      expect(isProved(program)).toBe(false);
    }
  });

  it.each([
    ["an inner finally", "", "try { ({ ...given }); } finally { closed = 1; }"],
    ["an inner catch", "", "try { ({ ...given }); } catch { closed = 1; throw 1; }"],
    [
      "a loop",
      CLOSING.replace("count", "1"),
      "for (const _item of list) { ({ ...given }); break; }",
    ],
    [
      "a list pattern",
      `${CLOSING.replace("count", "1")} const read = () => { ({ ...given }); return 1; };`,
      "const [_first = read()] = list;",
    ],
    [
      "a loop over a generator",
      "const list = function* () { try { yield 1; } finally { closed = 1; } };",
      "for (const _item of list()) { ({ ...given }); }",
    ],
    [
      "a block with a using declaration",
      "const held = { [Symbol.dispose]() { closed = 1; } };",
      "{ using _held = held; ({ ...given }); }",
    ],
  ])("tells a throw before %s from a throw in it", (_title, setup, region) => {
    const body = `${setup} try { "a" in given; ${region} closed = 2; } catch {} return closed;`;
    for (const [value, given] of [THROWS_FIRST, THROWS_LATER, "[{}]"].entries()) {
      const program = create(body, `exit.value !== ${value}`);
      expect(holdsInNode(program, given)).toBe(false);
      expect(isProved(program)).toBe(false);
    }
  });

  it("knows that a disposer may throw after an error", () => {
    const body = `const held = { [Symbol.dispose]() { ({ ...given }); } };
try { "a" in given; { using _held = held; throw 1; } } catch (error) { return error === 1; }`;
    const program = create(body, "typeof exit.value !== 'boolean' || exit.value === true");
    expect(isProved(program)).toBe(false);
  });

  it("tells both throws apart where a built-in closes an iterator of the try", () => {
    const body = `try {
  const own = { at: 1 };
  const list: any = {
    [Symbol.iterator]() { return this; },
    next() { return { done: false, value: 1 }; },
    return() { closed = own.at; return {}; },
  };
  Array.from(list, () => { "a" in given; own.at = 2; ({ ...given }); own.at = 3; throw 1; });
} catch {} return closed;`;
    for (const [index, given] of [THROWS_FIRST, THROWS_LATER, "[{}]"].entries()) {
      const program = create(body, `exit.value !== ${index + 1}`);
      expect(holdsInNode(program, given)).toBe(false);
      expect(isProved(program)).toBe(false);
    }
  });

  it("tells both throws apart by a write of a function with a contract", () => {
    const put = `export const put = (held: { at: number }, to: number): void => { held.at = to; };
TLA.contract(put, ({ args, exit }) => exit.ok && args[0].at === args[1]);
`;
    const body = `const own = { at: 1 }; try { "a" in given; put(own, 2); ({ ...given }); put(own, 3); } catch {} return own.at;`;
    for (const [index, given] of [THROWS_FIRST, THROWS_LATER, "[{}]"].entries()) {
      const program = put + create(body, `exit.value !== ${index + 1}`);
      expect(holdsInNode(program, given)).toBe(false);
      expect(isProved(program)).toBe(false);
    }
    const claim = "(exit.value === 1 || exit.value === 2 || exit.value === 3)";
    expect(isProved(put + create(body, claim))).toBe(true);
  });

  it.each(REGIONS)("proves what holds after every throw in %s", (_title, body) => {
    const program = create(body, "(exit.value === 1 || exit.value === 2 || exit.value === 3)");
    expect(isProved(program)).toBe(true);
  });

  it.each([
    ["a field", "const own = { at: 1 };", "", "own.at = STEP;", "own.at"],
    [
      "a variable that holds an object",
      "let own = { at: 1 };",
      "",
      "own = { at: STEP };",
      "own.at",
    ],
    ["a list that grows", "const own = [1];", "", "own.push(STEP);", "own.length"],
    ["a list", "const own = [1];", "", "own[0] = STEP;", "own[0]"],
    [
      "an object that the try stored",
      "let own = { at: 1 };",
      "const made = { at: 1 }; own = made;",
      "made.at = STEP;",
      "own.at",
    ],
    ["a map", 'const own = new Map([["at", 1]]);', "", 'own.set("at", STEP);', 'own.get("at")'],
    [
      "a field that a built-in writes",
      "const own = { at: 1 };",
      "",
      "Object.assign(own, { at: STEP });",
      "own.at",
    ],
    [
      "a field that a nested try writes",
      "const own = { at: 1 };",
      "",
      "try { own.at = STEP; } catch (error) { throw error; }",
      "own.at",
    ],
    [
      "a field that a method writes",
      "const own = { at: 1, put(to: number) { this.at = to; } };",
      "",
      "own.put(STEP);",
      "own.at",
    ],
    [
      "a field that a getter writes",
      "const own = { at: 1, get next() { this.at += 1; return 1; } };",
      "",
      "own.next;",
      "own.at",
    ],
  ])("tells both throws apart by %s", (_title, setup, start, step, read) => {
    const second = step.replace("STEP", "2");
    const third = step.replace("STEP", "3");
    const body = `${setup} try { ${start} "a" in given; ${second} ({ ...given }); ${third} } catch {} return ${read};`;
    for (const [index, given] of [THROWS_FIRST, THROWS_LATER, "[{}]"].entries()) {
      const program = create(body, `exit.value !== ${index + 1}`);
      expect(holdsInNode(program, given)).toBe(false);
      expect(isProved(program)).toBe(false);
    }
  });

  const createHanding = (step: string, claim: string) =>
    `export const run = (given: { a: number }): any => {
  const own = { at: 0 };
  let count = 1;
  const code: any = given;
  try { "b" in given; ${step} own.at = 1; count = 1; } catch {}
  return own.at + count;
};
TLA.contract(run, ({ exit }) => !exit.ok || ${claim});`;

  it.each([
    ["an object", "code.run(own);", "held.at = 7;"],
    ["an object in an object", "code.run({ inner: own });", "held.inner.at = 7;"],
    ["an object in a list", "code.run([own]);", "held[0].at = 7;"],
    [
      "an object in an object of the try",
      "const made = { inner: own }; code.run(made);",
      "held.inner.at = 7;",
    ],
    ["a function that writes an object", "code.run(() => { own.at = 7; });", "held();"],
    ["a function that writes a variable", "code.run(() => { count = 8; });", "held();"],
    ["a function that gives an object", "code.run(() => own);", "held().at = 7;"],
    ["a function in an object", "code.run({ go() { own.at = 7; } });", "held.go();"],
    ["a bound function", "code.run(function (this: any) { this.at = 7; }.bind(own));", "held();"],
    ["an object by new", "new code.run(own);", "held.at = 7;"],
    ["one of two values", "code.run(count === 1 ? own : null);", "held.at = 7;"],
    [
      "an object that it got before",
      "code.run(own); own.at = 1; code.run(own);",
      "if (held.at === 1) held.at = 7; else return;",
    ],
    [
      "an object that the code had already",
      "code.run(own); own.at = 1; code.run();",
      "const all: any = globalThis; if (held) { all.held = held; return; } all.held.at = 7;",
    ],
  ])("keeps what the caller's code changes by %s before it throws", (_title, step, change) => {
    const program = createHanding(step, "exit.value !== 8");
    const caller = `[{ a: 1, run: function (held: any) { ${change} throw new Error(); } }]`;
    expect(holdsInNode(program, caller)).toBe(false);
    expect(isProved(program)).toBe(false);
  });
});

const KEYS =
  "const own: any = { a: 1 }; STEP Object.keys(own).forEach((key) => { delete own[key]; }); return own.a === undefined ? 2 : 1;";
const BUMP = "const bump = async () => { count = 2; }; STEP Array.isArray(bump); return count;";

describe("contracts on a call whose skipped part may replace what the rest uses", () => {
  it.each([
    ["a deleted key after a test", KEYS.replace("STEP", '"n" in given;')],
    ["a deleted key after a copy", KEYS.replace("STEP", "({ ...given });")],
    ["a deleted key after a constructor", KEYS.replace("STEP", "new given();")],
    ["an async function after a test", BUMP.replace("STEP", '"n" in given;')],
    ["an async function after a copy", BUMP.replace("STEP", "({ ...given });")],
  ])("proves both outcomes of %s, and neither alone", (_title, body) => {
    expect(isProved(create(body, "(exit.value === 1 || exit.value === 2)"))).toBe(true);
    expect(isProved(create(body, "exit.value === 1"))).toBe(false);
    expect(isProved(create(body, "exit.value === 2"))).toBe(false);
  });
});

describe("contracts on an iterator that never ends", () => {
  it("stops with a refusal", () => {
    const program = `export const run = (): number => {
  const list: any = { next() { return { done: false, value: 1 }; } };
  Object.setPrototypeOf(list, Object.getPrototypeOf(Object.getPrototypeOf([].values())));
  return list.reduce((sum: number, value: number) => sum + value);
};
TLA.contract(run, ({ exit }) => exit.ok);`;
    expect(isProved(program)).toBe(false);
  });
});
