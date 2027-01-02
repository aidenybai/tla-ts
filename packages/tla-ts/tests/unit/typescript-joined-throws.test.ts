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

  it.each(REGIONS)("proves what holds after every throw in %s", (_title, body) => {
    const program = create(body, "(exit.value === 1 || exit.value === 2 || exit.value === 3)");
    expect(isProved(program)).toBe(true);
  });

  it("keeps an object that the caller's code gets between two throws", () => {
    const body = `const own = { at: 0 }; try { given(own); own.at = 1; given(own); } catch {} return own.at;`;
    const caller =
      "[(() => { let calls = 0; return (own: any) => { calls += 1; if (calls === 2) { own.at = 7; throw new Error(); } }; })()]";
    const program = create(body, "exit.value !== 7");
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
